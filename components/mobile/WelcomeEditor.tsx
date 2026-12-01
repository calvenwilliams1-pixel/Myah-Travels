"use client";

// The welcome editor (welcome editor, 2026-11-30): one route page —
// live iframe preview at the top (the real WelcomeView at phone
// width), layout picker with live thumbnails of her photo, inline
// fields, sticky save bar, localStorage draft. Saves are
// whole-document PUTs guarded by baseHash; a 409 offers "Use the
// latest" / "Keep my changes" instead of silently clobbering.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Image as ImageIcon, Monitor, Smartphone } from "lucide-react";
import { INPUT_CLASSES, LABEL_CLASSES } from "@/components/ui/Field";
import PhotoField from "@/components/shared/PhotoField";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { photoUrl } from "@/lib/itinerary-photos-shared";
import {
  WELCOME_BUTTON_PRESETS,
  WELCOME_CAPS,
  WELCOME_FOCAL_PRESETS,
  WELCOME_TEMPLATES,
  codePointLength,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";
import type { MobileWelcome } from "@/lib/mobile-api/welcome";

const DRAFT_KEY = "mct:welcome-draft";
const UPLOADS_PREFIX = "/api/uploads/";

type FieldErrors = Partial<Record<keyof WelcomeContent, string>>;
type DestId = (typeof WELCOME_BUTTON_PRESETS)[number]["id"] | "custom" | "stored";

function relativePath(photo: string): string | null {
  return photo.startsWith(UPLOADS_PREFIX) ? photo.slice(UPLOADS_PREFIX.length) : null;
}

function deriveDest(href: string): DestId {
  if (href === "") return "contact";
  const preset = WELCOME_BUTTON_PRESETS.find((p) => p.href === href);
  return preset ? preset.id : "stored";
}

function Counter({ value, cap }: { value: string; cap: number }) {
  const len = codePointLength(value);
  if (len <= Math.floor(cap * 0.85)) return null;
  return (
    <span
      className={`font-sans text-ui-caption ${len > cap ? "text-ui-danger font-medium" : "text-ui-subtle"}`}
      aria-live="polite"
    >
      {len} / {cap}
    </span>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="font-sans text-ui-secondary text-ui-danger mt-1">{message}</p>;
}

function ThumbPhoto({ photo, className }: { photo: string; className: string }) {
  if (!photo) {
    return (
      <div className={`${className} bg-ui-sunken flex items-center justify-center`}>
        <Icon icon={ImageIcon} size={18} className="text-ui-subtle" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- editor thumbnail of her current photo
    <img src={photo} alt="" className={`${className} object-cover`} />
  );
}

function LayoutThumb({
  id,
  photo,
  heading,
  text,
}: {
  id: WelcomeTemplateId;
  photo: string;
  heading: string;
  text: string;
}) {
  const head = heading || "Your heading";
  if (id === "overlay") {
    return (
      <div className="relative aspect-[16/10] overflow-hidden rounded-ui-sm bg-ui-sunken">
        <ThumbPhoto photo={photo} className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" aria-hidden="true" />
        <span className="absolute bottom-1 left-1.5 right-1.5 truncate font-sans text-[10px] font-semibold text-white"> {/* lint-ui-allow: layout-thumbnail miniature */}
          {head}
        </span>
      </div>
    );
  }
  if (id === "split") {
    return (
      <div className="flex gap-2">
        <div className="w-1/2 shrink-0 overflow-hidden rounded-ui-sm">
          <ThumbPhoto photo={photo} className="aspect-[4/3] w-full" />
        </div>
        <div className="min-w-0 flex-1 py-1">
          <span className="block truncate font-sans text-[10px] font-semibold text-ui-text">{head}</span> {/* lint-ui-allow: layout-thumbnail miniature */}
          <span className="mt-1 block truncate font-sans text-[9px] text-ui-muted"> {/* lint-ui-allow: layout-thumbnail miniature */}
            {text || "Your words"}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="overflow-hidden rounded-ui-sm">
        <ThumbPhoto photo={photo} className="aspect-[21/9] w-full" />
      </div>
      <span className="mt-1 block truncate text-center font-sans text-[10px] font-semibold text-ui-text"> {/* lint-ui-allow: layout-thumbnail miniature */}
        {head}
      </span>
    </div>
  );
}

export default function WelcomeEditor({ initial }: { initial: MobileWelcome }) {
  const { showToast } = useToast();
  const [template, setTemplate] = useState<WelcomeTemplateId>(initial.template);
  const [content, setContent] = useState<WelcomeContent>(initial.content);
  const [baseHash, setBaseHash] = useState(initial.baseHash);
  const [savedDoc, setSavedDoc] = useState(() =>
    JSON.stringify({ template: initial.template, content: initial.content })
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<MobileWelcome | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [customDest, setCustomDest] = useState(false);
  const [frameWidth, setFrameWidth] = useState<390 | 1280>(390);
  const [frameHeight, setFrameHeight] = useState(560);
  const [containerWidth, setContainerWidth] = useState(390);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameWrapRef = useRef<HTMLDivElement>(null);
  const saveKeyRef = useRef<{ key: string; payload: string } | null>(null);
  const draftLoadedRef = useRef(false);

  const dirty = useMemo(
    () => JSON.stringify({ template, content }) !== savedDoc,
    [template, content, savedDoc]
  );

  const set = useCallback(<K extends keyof WelcomeContent>(key: K, value: string) => {
    setContent((c) => ({ ...c, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setJustSaved(false);
  }, []);

  // Restore a leftover draft (force-quit mid-edit) once on mount.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw) as {
          template?: WelcomeTemplateId;
          content?: WelcomeContent;
          baseHash?: string;
        };
        if (draft.content && draft.template) {
          const draftDoc = JSON.stringify({ template: draft.template, content: draft.content });
          if (draftDoc !== JSON.stringify({ template: initial.template, content: initial.content })) {
            setTemplate(draft.template);
            // Drafts from before the focal preset lack photoFocal.
            setContent({ ...draft.content, photoFocal: draft.content.photoFocal ?? "center" });
            if (draft.baseHash) setBaseHash(draft.baseHash);
            setDraftRestored(true);
          }
        }
      }
    } catch {
      // A broken draft is no draft.
    }
    draftLoadedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft current while editing.
  useEffect(() => {
    if (!draftLoadedRef.current) return;
    try {
      if (dirty) {
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ template, content, baseHash }));
      } else {
        window.localStorage.removeItem(DRAFT_KEY);
      }
    } catch {
      // Storage full/blocked — the edit still works in memory.
    }
  }, [template, content, baseHash, dirty]);

  // Measure the preview container for scaling.
  useEffect(() => {
    const el = frameWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const sendPreview = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "welcome-preview", template, content, photoSrc: content.photo },
      window.location.origin
    );
  }, [template, content]);

  // Debounced preview updates as she types.
  useEffect(() => {
    const t = setTimeout(sendPreview, 250);
    return () => clearTimeout(t);
  }, [sendPreview]);

  // Frame → editor messages: ready + height.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: string; height?: number } | null;
      if (!data) return;
      if (data.type === "welcome-preview-ready") sendPreview();
      if (data.type === "welcome-preview-height" && typeof data.height === "number") {
        setFrameHeight(Math.max(200, Math.min(data.height, 1200)));
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sendPreview]);

  const scale = Math.min(1, containerWidth / frameWidth);

  const dest: DestId = customDest ? "custom" : deriveDest(content.buttonHref);

  function pickPreset(href: string) {
    setCustomDest(false);
    set("buttonHref", href);
  }

  async function save(overrideBaseHash?: string) {
    const payload = JSON.stringify({
      baseHash: overrideBaseHash ?? baseHash,
      template,
      content,
    });
    if (!saveKeyRef.current || saveKeyRef.current.payload !== payload) {
      saveKeyRef.current = { key: crypto.randomUUID(), payload };
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await mutationFetch("/api/m/welcome", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": saveKeyRef.current.key,
        },
        body: payload,
      });
      const data = (await res.json().catch(() => null)) as {
        baseHash?: string;
        current?: MobileWelcome;
        error?: { code?: string; message?: string; fields?: FieldErrors };
      } | null;
      if (res.status === 200 && data?.baseHash) {
        setBaseHash(data.baseHash);
        setSavedDoc(JSON.stringify({ template, content }));
        setErrors({});
        setConflict(null);
        setJustSaved(true);
        saveKeyRef.current = null;
        try {
          window.localStorage.removeItem(DRAFT_KEY);
        } catch {
          // ignore
        }
        showToast("Saved. Your homepage is updated.", { variant: "success" });
        return;
      }
      if (res.status === 409 && data?.current) {
        setConflict(data.current);
        return;
      }
      if (res.status === 422 && data?.error?.fields) {
        setErrors(data.error.fields);
        setSaveError(data.error.message ?? "Some of the welcome needs a fix.");
        return;
      }
      setSaveError(data?.error?.message ?? "Couldn't save. Please try again.");
    } catch {
      setSaveError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  function useLatest() {
    if (!conflict) return;
    setTemplate(conflict.template);
    setContent(conflict.content);
    setBaseHash(conflict.baseHash);
    setSavedDoc(JSON.stringify({ template: conflict.template, content: conflict.content }));
    setErrors({});
    setConflict(null);
    setJustSaved(false);
    setCustomDest(false);
    saveKeyRef.current = null;
  }

  const photoRel = relativePath(content.photo);
  const isExternalPhoto = content.photo !== "" && photoRel === null;
  const inputCls = INPUT_CLASSES;
  const labelCls = LABEL_CLASSES;

  return (
    <div className="pb-28">
      {draftRestored && (
        <p className="mb-3 rounded-ui bg-info/10 px-3 py-2 font-sans text-ui-secondary text-blue-800">
          Picked up where you left off — your unsaved changes are back.
        </p>
      )}

      {conflict && (
        <div className="mb-4 rounded-ui-lg border border-ui-warning/50 bg-ui-warning-bg p-3">
          <p className="font-sans text-ui-secondary font-medium text-ui-text">
            This was changed on another device. Here&apos;s the latest.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="subtle" size="touch" onClick={useLatest}>
              Use the latest
            </Button>
            <Button
              variant="primary"
              size="touch"
              disabled={saving}
              onClick={() => void save(conflict.baseHash)}
            >
              Keep my changes
            </Button>
          </div>
        </div>
      )}

      {/* Live preview */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-y-2">
        <span className="font-sans text-ui-secondary font-semibold uppercase tracking-wide text-ui-muted">
          Preview{dirty ? " — not live yet" : ""}
        </span>
        <div className="flex gap-1" role="group" aria-label="Preview size">
          <button
            type="button"
            aria-pressed={frameWidth === 390}
            onClick={() => setFrameWidth(390)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              frameWidth === 390
                ? "bg-primary text-[var(--color-on-primary)]"
                : "border border-ui-border-strong bg-surface text-ui-text"
            }`}
          >
            <Icon icon={Smartphone} size={16} /> Phone
          </button>
          <button
            type="button"
            aria-pressed={frameWidth === 1280}
            onClick={() => setFrameWidth(1280)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              frameWidth === 1280
                ? "bg-primary text-[var(--color-on-primary)]"
                : "border border-ui-border-strong bg-surface text-ui-text"
            }`}
          >
            <Icon icon={Monitor} size={16} /> Computer
          </button>
        </div>
      </div>
      <div
        ref={frameWrapRef}
        className="relative mb-6 overflow-hidden rounded-ui-lg border border-ui-border bg-white shadow-card"
        style={{ height: Math.round(frameHeight * scale) }}
      >
        <iframe
          ref={iframeRef}
          src="/m/welcome/preview-frame"
          title="Homepage welcome preview"
          onLoad={sendPreview}
          className="absolute left-1/2 top-0 border-0"
          style={{
            width: frameWidth,
            height: frameHeight,
            transform: `translateX(-50%) scale(${scale})`,
            transformOrigin: "top center",
          }}
        />
      </div>

      {/* Layout picker */}
      <span className={labelCls}>Layout</span>
      <div className="mb-1 grid grid-cols-3 gap-2" role="group" aria-label="Layout">
        {WELCOME_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={template === t.id}
            onClick={() => {
              setTemplate(t.id);
              setJustSaved(false);
            }}
            className={`rounded-ui-lg border bg-surface p-2 text-left shadow-card transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              template === t.id ? "border-primary ring-2 ring-primary/40" : "border-ui-border"
            }`}
          >
            <LayoutThumb id={t.id} photo={content.photo} heading={content.heading} text={content.text} />
            <span className="mt-2 block font-sans text-ui-secondary font-medium text-ui-text">{t.name}</span>
            <span className="block font-sans text-ui-caption leading-4 text-ui-muted">{t.blurb}</span>
          </button>
        ))}
      </div>
      {!content.photo && (
        <p className="mb-3 font-sans text-ui-caption text-ui-subtle">Add a photo to see it here.</p>
      )}
      {template === "overlay" && (
        <p className="mb-3 font-sans text-ui-caption text-ui-subtle">
          A dark tint keeps your words readable on busy photos.
        </p>
      )}

      <div className="space-y-6">
        {/* Photo */}
        <div>
          {isExternalPhoto && (
            <div className="mb-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- current homepage photo */}
              <img
                src={content.photo}
                alt=""
                className="w-full max-h-64 object-cover rounded-ui border border-ui-border"
              />
              <p className="text-ui-caption text-ui-subtle mt-1">
                This is your current homepage photo. Pick a new one below to replace it.
              </p>
            </div>
          )}
          <PhotoField
            value={photoRel}
            onChange={(path) => set("photo", path ? photoUrl(path) : "")}
            uploadUrl="/api/m/itinerary-photos"
            uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
            uploadKind="welcome"
            libraryUrl="/api/m/media?welcome=1"
            pickerVariant="mobile"
            downscaleMaxDim={2400}
            label="Photo"
            onBusyChange={setPhotoBusy}
          />
          <p className="mt-1 font-sans text-ui-caption text-ui-subtle">
            Wide photos work best. This photo will be public.
          </p>
          <FieldError message={errors.photo} />
          {content.photo !== "" && (
            <div className="mt-3">
              <span className={labelCls}>Photo position</span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Photo position">
                {WELCOME_FOCAL_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={content.photoFocal === p.id}
                    onClick={() => set("photoFocal", p.id)}
                    className={`rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      content.photoFocal === p.id
                        ? "bg-primary text-[var(--color-on-primary)]"
                        : "border border-ui-border-strong bg-surface text-ui-text"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 font-sans text-ui-caption text-ui-subtle">
                Which part of the photo stays in view.
              </p>
            </div>
          )}
        </div>

        {/* Heading */}
        <div>
          <div className="flex items-baseline justify-between">
            <label className={labelCls} htmlFor="welcome-heading">
              Heading
            </label>
            <Counter value={content.heading} cap={WELCOME_CAPS.heading} />
          </div>
          <input
            id="welcome-heading"
            className={inputCls}
            value={content.heading}
            onChange={(e) => set("heading", e.target.value)}
            placeholder="Welcome to MyCalTravels"
          />
          <FieldError message={errors.heading} />
        </div>

        {/* Your words */}
        <div>
          <div className="flex items-baseline justify-between">
            <label className={labelCls} htmlFor="welcome-text">
              Your words
            </label>
            <Counter value={content.text} cap={WELCOME_CAPS.text} />
          </div>
          <textarea
            id="welcome-text"
            className={inputCls}
            rows={5}
            value={content.text}
            onChange={(e) => set("text", e.target.value)}
            placeholder="A line or two about you and your trips."
          />
          <FieldError message={errors.text} />
        </div>

        {/* Button */}
        <div>
          <div className="flex items-baseline justify-between">
            <label className={labelCls} htmlFor="welcome-btn-label">
              Button words
            </label>
            <Counter value={content.buttonLabel} cap={WELCOME_CAPS.buttonLabel} />
          </div>
          <input
            id="welcome-btn-label"
            className={inputCls}
            value={content.buttonLabel}
            onChange={(e) => set("buttonLabel", e.target.value)}
            placeholder="Plan a trip with me"
          />
          <FieldError message={errors.buttonLabel} />
        </div>

        <div>
          <span className={labelCls}>Button goes to</span>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Button goes to">
            {WELCOME_BUTTON_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={dest === p.id}
                onClick={() => pickPreset(p.href)}
                className={`rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  dest === p.id
                    ? "bg-primary text-[var(--color-on-primary)]"
                    : "border border-ui-border-strong bg-surface text-ui-text"
                }`}
              >
                {p.label}
              </button>
            ))}
            {dest === "stored" && (
              <span className="inline-flex min-h-11 items-center rounded-full bg-primary px-3 font-sans text-ui-secondary font-medium text-[var(--color-on-primary)]">
                Custom link: {content.buttonHref}
              </span>
            )}
            <button
              type="button"
              aria-pressed={dest === "custom"}
              onClick={() => setCustomDest(true)}
              className={`rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                dest === "custom"
                  ? "bg-primary text-[var(--color-on-primary)]"
                  : "border border-ui-border-strong bg-surface text-ui-text"
              }`}
            >
              A web address
            </button>
          </div>
          {dest === "custom" && (
            <input
              className={`${inputCls} mt-2`}
              value={content.buttonHref}
              onChange={(e) => set("buttonHref", e.target.value)}
              placeholder="https://example.com"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              aria-label="Web address"
            />
          )}
          <FieldError message={errors.buttonHref} />
        </div>

        <p className="font-sans text-ui-secondary text-ui-muted">
          Your newest posts appear below this automatically.
        </p>
      </div>

      {/* Sticky save bar */}
      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface p-3 shadow-raise">
          <span className="min-w-0 flex-1 font-sans text-ui-secondary text-ui-muted" aria-live="polite">
            {saveError ? (
              <span className="text-ui-danger">{saveError}</span>
            ) : photoBusy ? (
              "Uploading photo…"
            ) : dirty ? (
              "Unsaved changes"
            ) : justSaved ? (
              <span className="inline-flex items-center gap-1">
                <Icon icon={Check} size={16} /> Saved
              </span>
            ) : (
              "Everything saved"
            )}
          </span>
          {justSaved && !dirty && (
            <a
              href="/"
              className="inline-flex min-h-11 items-center rounded-lg px-3 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              See it live
            </a>
          )}
          <Button
            variant="primary"
            size="touch"
            disabled={!dirty || saving || photoBusy}
            isLoading={saving}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
