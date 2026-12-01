"use client";

import React, { useState } from "react";
import {
  WELCOME_BUTTON_PRESETS,
  WELCOME_CAPS,
  WELCOME_FOCAL_PRESETS,
  WELCOME_TEMPLATES,
  codePointLength,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";
import WelcomeView from "@/components/homepage/WelcomeView";
import { saveWelcomeSettings } from "./actions";

interface Props {
  initialTemplate: WelcomeTemplateId;
  initialContent: WelcomeContent;
  initialBaseHash: string;
}

const inputCls =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none";
const labelCls = "block text-sm font-medium text-gray-700 mb-1";
const errorCls = "mt-1 text-sm text-red-600";

type DestId = (typeof WELCOME_BUTTON_PRESETS)[number]["id"] | "custom" | "stored";

function deriveDest(href: string): DestId {
  if (href === "") return "contact";
  const preset = WELCOME_BUTTON_PRESETS.find((p) => p.href === href);
  return preset ? preset.id : "stored";
}

/** Character counter past ~85% of cap (same rule as the phone). */
function Counter({ value, cap }: { value: string; cap: number }) {
  const len = codePointLength(value);
  if (len <= Math.floor(cap * 0.85)) return null;
  return (
    <span
      className={`text-xs ${len > cap ? "text-red-600 font-medium" : "text-gray-500"}`}
      aria-live="polite"
    >
      {len} / {cap}
    </span>
  );
}

interface ConflictState {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  baseHash: string;
}

/**
 * The welcome editor (Cal, 2026-11-24): designed templates only. The
 * freeform canvas editor that used to sit below this form rendered
 * the welcome too small on phones, and Cal had it dropped entirely
 * later the same day, code and all. Her welcome words and photo live
 * in these fields now; they were carried over from the canvas before
 * it went, so nothing she wrote was lost.
 *
 * The photo is a real upload now, the same /api/upload the portal
 * hero editor uses: pick a picture and its address fills in on its
 * own, instead of pasting an address by hand.
 *
 * Saves go through the shared welcome core (2026-11-30): over-long
 * text comes back as a field error instead of being silently cut.
 *
 * Parity pass (2026-12-01): curated button-destination picker,
 * character counters, live preview, photo position (focal) chips,
 * and the baseHash stale-edit guard — the phone editor's twin.
 */
export default function WelcomeSettingsForm({
  initialTemplate,
  initialContent,
  initialBaseHash,
}: Props) {
  const [template, setTemplate] = useState(initialTemplate);
  const [content, setContent] = useState(initialContent);
  const [baseHash, setBaseHash] = useState(initialBaseHash);
  const [customDest, setCustomDest] = useState(false);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [errors, setErrors] = useState<Partial<Record<keyof WelcomeContent, string>>>({});
  const [saveError, setSaveError] = useState("");

  function set<K extends keyof WelcomeContent>(key: K, value: string) {
    setContent((c) => ({ ...c, [key]: value }));
    setSaved(false);
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  const dest: DestId = customDest ? "custom" : deriveDest(content.buttonHref);

  function pickPreset(href: string) {
    setCustomDest(false);
    set("buttonHref", href);
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadError("");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", "welcome");

    try {
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (data.success && data.filePath) {
        set("photo", `/api/uploads/${data.filePath}`);
      } else {
        setUploadError("That photo didn't upload. Try again.");
      }
    } catch {
      setUploadError("That photo didn't upload. Try again.");
    }

    setUploading(false);
    e.target.value = "";
  }

  async function onSave(overrideBaseHash?: string) {
    setSaving(true);
    setSaveError("");
    try {
      const result = await saveWelcomeSettings({
        template,
        content,
        baseHash: overrideBaseHash ?? baseHash,
      });
      if (result.ok) {
        setBaseHash(result.baseHash);
        setErrors({});
        setConflict(null);
        setSaved(true);
      } else if ("conflict" in result && result.conflict) {
        setConflict(result.current);
      } else if ("fields" in result) {
        setErrors(result.fields);
      }
    } catch {
      setSaveError("Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function useLatest() {
    if (!conflict) return;
    setTemplate(conflict.template);
    setContent(conflict.content);
    setBaseHash(conflict.baseHash);
    setCustomDest(false);
    setConflict(null);
    setSaved(false);
  }

  return (
    <div className="space-y-6">
      {/* Live preview: the real WelcomeView with draft content. */}
      <div className="rounded-lg border border-gray-200 overflow-hidden">
        <p className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500 bg-gray-50 border-b border-gray-200">
          Preview — not live yet
        </p>
        <WelcomeView template={template} content={content} preview />
      </div>

      <div className="rounded-lg border border-gray-200 p-5">
        <h2 className="mb-1 text-lg font-semibold">Welcome section</h2>
        <p className="mb-5 text-sm text-gray-600">
          This is the first thing visitors see. Pick a designed layout, add your photo and
          words. It always looks right, on phones too.
        </p>

        {conflict && (
          <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3">
            <p className="text-sm font-medium text-gray-800">
              This was changed on another device. Here&apos;s the latest.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={useLatest}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50"
              >
                Use the latest
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void onSave(conflict.baseHash)}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark disabled:opacity-60"
              >
                Keep my changes
              </button>
            </div>
          </div>
        )}

        <div className="space-y-5">
          <div>
            <span className={labelCls}>Layout</span>
            <div className="grid gap-2 md:grid-cols-3">
              {WELCOME_TEMPLATES.map((t) => (
                <label
                  key={t.id}
                  className={`cursor-pointer rounded-lg border px-4 py-3 ${
                    template === t.id ? "border-primary bg-primary/5" : "border-gray-200"
                  }`}
                >
                  <input
                    type="radio"
                    name="welcome-template"
                    checked={template === t.id}
                    onChange={() => { setTemplate(t.id); setSaved(false); }}
                    className="sr-only"
                  />
                  <span className="block text-sm font-medium">{t.name}</span>
                  <span className="block text-sm text-gray-600">{t.blurb}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className={labelCls}>Photo</span>
            {content.photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={content.photo}
                alt=""
                className="mb-2 h-24 w-auto rounded-lg border border-gray-200 object-cover"
              />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                  disabled={uploading}
                />
                <span className="inline-block min-h-[44px] rounded-lg bg-gray-100 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-200">
                  {uploading ? "Uploading..." : content.photo ? "Replace photo" : "Upload a photo"}
                </span>
              </label>
              <span className="text-sm text-gray-500">
                Pick a photo from your phone or computer. It fills in here on its own.
              </span>
            </div>
            {uploadError && <p className="mt-2 text-sm text-red-600">{uploadError}</p>}
            {errors.photo && <p className={errorCls}>{errors.photo}</p>}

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
                      className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                        content.photoFocal === p.id
                          ? "bg-primary text-white"
                          : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Which part of the photo stays in view.
                </p>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <label className={labelCls} htmlFor="welcome-heading">Heading</label>
              <Counter value={content.heading} cap={WELCOME_CAPS.heading} />
            </div>
            <input
              id="welcome-heading"
              className={inputCls}
              value={content.heading}
              onChange={(e) => set("heading", e.target.value)}
            />
            {errors.heading && <p className={errorCls}>{errors.heading}</p>}
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <label className={labelCls} htmlFor="welcome-text">Your words</label>
              <Counter value={content.text} cap={WELCOME_CAPS.text} />
            </div>
            <textarea
              id="welcome-text"
              className={inputCls}
              rows={4}
              value={content.text}
              onChange={(e) => set("text", e.target.value)}
            />
            {errors.text && <p className={errorCls}>{errors.text}</p>}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <div className="flex items-baseline justify-between">
                <label className={labelCls} htmlFor="welcome-btn-label">Button label</label>
                <Counter value={content.buttonLabel} cap={WELCOME_CAPS.buttonLabel} />
              </div>
              <input
                id="welcome-btn-label"
                className={inputCls}
                value={content.buttonLabel}
                onChange={(e) => set("buttonLabel", e.target.value)}
              />
              {errors.buttonLabel && <p className={errorCls}>{errors.buttonLabel}</p>}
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
                    className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                      dest === p.id
                        ? "bg-primary text-white"
                        : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                {dest === "stored" && (
                  <span className="inline-flex items-center rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-white">
                    Custom link: {content.buttonHref}
                  </span>
                )}
                <button
                  type="button"
                  aria-pressed={dest === "custom"}
                  onClick={() => setCustomDest(true)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                    dest === "custom"
                      ? "bg-primary text-white"
                      : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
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
              {errors.buttonHref && <p className={errorCls}>{errors.buttonHref}</p>}
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void onSave()}
            disabled={saving}
            className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save welcome settings"}
          </button>
          {saved && <span className="text-sm text-gray-600">Saved ✓. Check the homepage.</span>}
          {saveError && <span className="text-sm text-red-600">{saveError}</span>}
        </div>
      </div>
    </div>
  );
}
