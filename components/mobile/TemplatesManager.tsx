"use client";

// Template Manager for the phone (parity slice B, 2026-12-01):
// the /m counterpart of the desktop Template Manager. Same
// backend (templates table via /api/m/templates), same semantics
// — edit name/description/theme/arrangement, duplicate, delete
// custom templates (refused while posts use them), reset
// built-in starters to their originals. The arrangement editor
// is taps only (add from a picker, chevrons to reorder) — no
// drag, per the phone guardrails.

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlignLeft,
  Camera,
  ChevronDown,
  ChevronUp,
  Heading2,
  Image as ImageIcon,
  Megaphone,
  MessageSquare,
  Plus,
  Scale,
  Star,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import {
  INPUT_CLASSES,
  TEXTAREA_CLASSES,
  LABEL_CLASSES,
  HELPER_CLASSES,
  ERROR_CLASSES,
} from "@/components/ui/Field";
import {
  CTA_PRIMARY,
  CTA_SECONDARY,
  CTA_DANGER_SOLID,
} from "@/components/ui/cta-classes";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";
import { getAllBlockDefinitions, getBlockDefinition } from "@/lib/blocks/registry";
import { LAYOUT_BLOCK_TYPES } from "@/lib/blocks/layout";
import type { MobileTemplate } from "@/lib/mobile-api/templates";
import type { BlockType } from "@/types/blocks";

// Same lucide mapping the post editor uses for block types (the
// registry's emoji strings stay desktop-only).
const BLOCK_ICONS: Record<string, LucideIcon> = {
  title: Heading2,
  body: AlignLeft,
  hero: ImageIcon,
  image: ImageIcon,
  gallery: Camera,
  quickFacts: Zap,
  quote: MessageSquare,
  prosCons: Scale,
  verdict: Star,
  callout: Megaphone,
};

const THEMES = [
  { value: "minimal", label: "Minimal" },
  { value: "travel", label: "Travel" },
  { value: "review", label: "Review" },
] as const;

type ThemeValue = (typeof THEMES)[number]["value"];

interface EditorState {
  mode: "create" | "edit";
  id: string | null;
  isStarter: boolean;
  name: string;
  description: string;
  themeVariant: ThemeValue;
  layout: BlockType[];
}

const PRIMARY_LINK_CLASSES =
  "flex min-h-11 items-center justify-center gap-2 rounded-ui bg-primary px-4 py-3 font-sans text-ui-row font-medium text-[var(--color-on-primary)] transition duration-press hover:bg-primary-dark active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";

const SMALL_BUTTON_CLASSES =
  "min-h-11 rounded-ui border border-ui-border-strong bg-surface px-4 py-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40";

export default function TemplatesManager() {
  const [templates, setTemplates] = useState<MobileTemplate[] | null>(null);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirm, setConfirm] = useState<{
    kind: "delete" | "reset";
    template: MobileTemplate;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const saveKeyRef = useRef(crypto.randomUUID());
  const blockDefinitions = getAllBlockDefinitions();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/m/templates");
      const data = (await res.json().catch(() => null)) as {
        templates?: MobileTemplate[];
      } | null;
      if (!res.ok || !Array.isArray(data?.templates)) {
        setError("Couldn't load your templates. Check your connection and try again.");
        return;
      }
      setTemplates(data.templates);
    } catch {
      setError("Couldn't load your templates. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    saveKeyRef.current = crypto.randomUUID();
    setEditorError(null);
    setPickerOpen(false);
    setEditor({
      mode: "create",
      id: null,
      isStarter: false,
      name: "",
      description: "",
      themeVariant: "minimal",
      layout: [],
    });
  }

  function openEdit(t: MobileTemplate) {
    saveKeyRef.current = crypto.randomUUID();
    setEditorError(null);
    setPickerOpen(false);
    setEditor({
      mode: "edit",
      id: t.id,
      isStarter: t.isStarter,
      name: t.name,
      description: t.description ?? "",
      themeVariant: (THEMES.some((th) => th.value === t.themeVariant)
        ? t.themeVariant
        : "minimal") as ThemeValue,
      layout: [...t.layout],
    });
  }

  async function saveEditor() {
    if (!editor || busy) return;
    setBusy(true);
    setEditorError(null);
    try {
      const isCreate = editor.mode === "create";
      const res = await fetch(
        isCreate ? "/api/m/templates" : `/api/m/templates/${editor.id}`,
        {
          method: isCreate ? "POST" : "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": saveKeyRef.current,
          },
          body: JSON.stringify({
            name: editor.name.trim(),
            description: editor.description,
            themeVariant: editor.themeVariant,
            layout: editor.layout,
          }),
        }
      );
      const data = (await res.json().catch(() => null)) as {
        template?: { name?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setEditorError(
          data?.error?.message ?? "That template could not be saved."
        );
        // A refused save stored nothing, so a corrected retry may
        // reuse the key; a fresh one is equally safe.
        saveKeyRef.current = crypto.randomUUID();
        return;
      }
      setStatusMsg(`Saved "${data?.template?.name ?? editor.name.trim()}".`);
      setEditor(null);
      await load();
    } catch {
      setEditorError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function duplicate(t: MobileTemplate) {
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    setError(null);
    try {
      const res = await fetch("/api/m/templates", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: `${t.name} copy`,
          description: t.description ?? "",
          themeVariant: t.themeVariant,
          layout: t.layout,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        template?: { name?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "That template could not be duplicated.");
        return;
      }
      setStatusMsg(`Duplicated as "${data?.template?.name ?? `${t.name} copy`}".`);
      await load();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function runConfirm() {
    if (!confirm || busy) return;
    const { kind, template } = confirm;
    setBusy(true);
    try {
      const res = await fetch(`/api/m/templates/${template.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(data?.error?.message ?? "That didn't work. Try again.");
        setConfirm(null);
        return;
      }
      setStatusMsg(
        kind === "reset"
          ? `"${template.name}" is back to the built-in original.`
          : `Deleted "${template.name}".`
      );
      setConfirm(null);
      await load();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  function moveLayout(index: number, direction: "up" | "down") {
    setEditor((prev) => {
      if (!prev) return prev;
      const target = direction === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= prev.layout.length) return prev;
      const layout = [...prev.layout];
      const [item] = layout.splice(index, 1);
      layout.splice(target, 0, item);
      return { ...prev, layout };
    });
  }

  const editorValid =
    editor !== null && editor.name.trim().length > 0 && editor.layout.length > 0;

  return (
    <div>
      <BackLink href="/m/posts">Posts</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-3 mb-1">
        Templates
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        A template is the starting shape of a post: the sections it
        opens with, in order. Pick one when you write a post.
      </p>

      <button
        type="button"
        onClick={openCreate}
        className={`${PRIMARY_LINK_CLASSES} w-full mb-4`}
      >
        <Icon icon={Plus} size={18} /> New template
      </button>

      {statusMsg && (
        <p className="text-ui-secondary text-ui-success mb-3" role="status">
          {statusMsg}
        </p>
      )}
      {error && (
        <div className="bg-ui-danger-bg border border-ui-danger/20 text-ui-danger rounded-ui p-3 mb-4 font-sans text-ui-secondary">
          {error}{" "}
          <button type="button" className="underline font-medium" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading && templates === null ? (
        showSkeleton ? (
          <SkeletonList />
        ) : null
      ) : templates !== null && templates.length === 0 && !error ? (
        <EmptyState
          icon={Plus}
          title="No templates yet. Make one and new posts can start from it."
          action={
            <button type="button" onClick={openCreate} className={PRIMARY_LINK_CLASSES}>
              New template
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {(templates ?? []).map((t) => {
            const usedBy = t.postCount;
            const deleteBlocked = !t.isStarter && usedBy > 0;
            return (
              <div
                key={t.id}
                className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-sans text-ui-row font-semibold text-ui-text">
                    {t.name}
                  </h2>
                  {t.isStarter && <Chip tone="neutral">Built-in</Chip>}
                  {t.isStarter && t.hasOverride && (
                    <Chip tone="brand">Your version</Chip>
                  )}
                </div>
                <p className="text-ui-caption text-ui-muted mt-1">
                  {usedBy === 0
                    ? "Not used by any post yet"
                    : `Used by ${usedBy} post${usedBy === 1 ? "" : "s"}`}
                </p>
                {t.description && (
                  <p className="text-ui-secondary text-ui-muted mt-1">
                    {t.description}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 mt-3">
                  {t.layout.map((type, i) => {
                    const def = blockDefinitions.find((b) => b.type === type);
                    return (
                      <span
                        key={`${type}-${i}`}
                        className="inline-flex items-center gap-2 rounded-ui-sm bg-black/[0.04] px-2 py-1 font-sans text-ui-caption text-ui-muted"
                      >
                        <Icon icon={BLOCK_ICONS[type] ?? AlignLeft} size={13} />
                        {def?.label ?? type}
                      </span>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2 mt-4">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openEdit(t)}
                    className="min-h-11 rounded-ui bg-primary px-4 py-2 font-sans text-ui-secondary font-medium text-[var(--color-on-primary)] transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void duplicate(t)}
                    className={SMALL_BUTTON_CLASSES}
                  >
                    Duplicate
                  </button>
                  {t.isStarter && t.hasOverride && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirm({ kind: "reset", template: t })}
                      className={SMALL_BUTTON_CLASSES}
                    >
                      Reset
                    </button>
                  )}
                  {!t.isStarter && (
                    <button
                      type="button"
                      disabled={busy || deleteBlocked}
                      onClick={() => setConfirm({ kind: "delete", template: t })}
                      className={`${SMALL_BUTTON_CLASSES} text-ui-danger`}
                    >
                      Delete
                    </button>
                  )}
                </div>
                {deleteBlocked && (
                  <p className="text-ui-caption text-ui-muted mt-2">
                    Delete is off while posts use this template. Those
                    posts need a different template first.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Template editor */}
      {editor && (
        <Sheet
          title={editor.mode === "create" ? "New template" : "Edit template"}
          ariaLabel={editor.mode === "create" ? "New template" : "Edit template"}
          zClass="z-[60]"
          tall
          onClose={() => setEditor(null)}
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || !editorValid}
                onClick={() => void saveEditor()}
                className={`${CTA_PRIMARY} flex-1`}
              >
                {busy ? "Saving…" : "Save template"}
              </button>
              <button
                type="button"
                onClick={() => setEditor(null)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Cancel
              </button>
            </div>
          }
        >
          {editor.isStarter && (
            <p className="text-ui-secondary text-ui-muted mb-4">
              This is a built-in template. Saving keeps your version
              here, and you can reset it back to the original from the
              list any time.
            </p>
          )}
          {editorError && <p className={`${ERROR_CLASSES} mb-3`}>{editorError}</p>}

          <div className="mb-4">
            <label htmlFor="template-name" className={LABEL_CLASSES}>
              Name
            </label>
            <input
              id="template-name"
              type="text"
              value={editor.name}
              onChange={(e) =>
                setEditor((prev) => (prev ? { ...prev, name: e.target.value } : prev))
              }
              placeholder="e.g. Beach Trip"
              maxLength={100}
              className={INPUT_CLASSES}
            />
          </div>

          <div className="mb-4">
            <label htmlFor="template-description" className={LABEL_CLASSES}>
              Description
            </label>
            <textarea
              id="template-description"
              value={editor.description}
              onChange={(e) =>
                setEditor((prev) =>
                  prev ? { ...prev, description: e.target.value } : prev
                )
              }
              placeholder="What is this template for?"
              maxLength={500}
              rows={2}
              className={TEXTAREA_CLASSES}
            />
          </div>

          <div className="mb-4">
            <span className={LABEL_CLASSES}>Theme</span>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
              {THEMES.map((th) => (
                <button
                  key={th.value}
                  type="button"
                  role="radio"
                  aria-checked={editor.themeVariant === th.value}
                  onClick={() =>
                    setEditor((prev) =>
                      prev ? { ...prev, themeVariant: th.value } : prev
                    )
                  }
                  className={`min-h-11 rounded-ui border px-3 py-2 font-sans text-ui-secondary font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    editor.themeVariant === th.value
                      ? "border-primary bg-primary/10 text-[var(--color-primary-text)]"
                      : "border-ui-border-strong bg-surface text-ui-text"
                  }`}
                >
                  {th.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-2">
            <span className={LABEL_CLASSES}>Sections, in order</span>
            {editor.layout.length === 0 ? (
              <p className="rounded-ui border border-dashed border-ui-border-strong px-4 py-3 text-ui-secondary text-ui-muted">
                Nothing here yet. Add a section below and it lands in
                this list.
              </p>
            ) : (
              <ul className="space-y-2">
                {editor.layout.map((type, i) => {
                  const def = getBlockDefinition(type);
                  return (
                    <li
                      key={`${type}-${i}`}
                      className="flex items-center gap-2 rounded-ui border border-ui-border bg-surface px-3 py-2"
                    >
                      <Icon
                        icon={BLOCK_ICONS[type] ?? AlignLeft}
                        size={18}
                        className="text-ui-subtle shrink-0"
                      />
                      <span className="min-w-0 flex-1 font-sans text-ui-secondary font-medium text-ui-text">
                        {def?.label ?? type}
                      </span>
                      <button
                        type="button"
                        aria-label={`Move ${def?.label ?? type} up`}
                        disabled={i === 0}
                        onClick={() => moveLayout(i, "up")}
                        className="min-w-11 min-h-11 flex items-center justify-center rounded-ui-sm text-ui-subtle disabled:opacity-30 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                      >
                        <Icon icon={ChevronUp} size={18} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${def?.label ?? type} down`}
                        disabled={i === editor.layout.length - 1}
                        onClick={() => moveLayout(i, "down")}
                        className="min-w-11 min-h-11 flex items-center justify-center rounded-ui-sm text-ui-subtle disabled:opacity-30 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                      >
                        <Icon icon={ChevronDown} size={18} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${def?.label ?? type}`}
                        onClick={() =>
                          setEditor((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  layout: prev.layout.filter((_, j) => j !== i),
                                }
                              : prev
                          )
                        }
                        className="min-w-11 min-h-11 flex items-center justify-center rounded-ui-sm text-ui-subtle transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                      >
                        <Icon icon={X} size={18} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              aria-expanded={pickerOpen}
              className="mt-3 w-full min-h-11 rounded-ui border border-ui-border-strong bg-surface px-4 py-2 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Add a section
            </button>
            {pickerOpen && (
              <ul className="mt-2 space-y-1">
                {LAYOUT_BLOCK_TYPES.map((type) => {
                  const def = blockDefinitions.find((b) => b.type === type);
                  if (!def) return null;
                  return (
                    <li key={type}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditor((prev) =>
                            prev ? { ...prev, layout: [...prev.layout, type] } : prev
                          );
                          setPickerOpen(false);
                        }}
                        className="w-full text-left font-sans text-ui-secondary flex items-center gap-3 py-2 px-1 min-h-14 rounded-ui-sm transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                      >
                        <Icon
                          icon={BLOCK_ICONS[type] ?? AlignLeft}
                          size={20}
                          className="text-ui-subtle shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium text-ui-text">{def.label}</span>
                          <span className="block text-ui-caption text-ui-subtle">
                            {def.description}
                          </span>
                        </span>
                        <Icon icon={Plus} size={16} className="text-ui-subtle shrink-0" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!editor.name.trim() && (
              <p className={HELPER_CLASSES}>Give it a name first.</p>
            )}
            {editor.name.trim() && editor.layout.length === 0 && (
              <p className={HELPER_CLASSES}>Add at least one section.</p>
            )}
          </div>
        </Sheet>
      )}

      {/* Delete / reset confirm */}
      {confirm && (
        <Sheet
          title={
            confirm.kind === "reset"
              ? `Reset "${confirm.template.name}"?`
              : `Delete "${confirm.template.name}"?`
          }
          ariaLabel={confirm.kind === "reset" ? "Reset template" : "Delete template"}
          zClass="z-[60]"
          onClose={() => setConfirm(null)}
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runConfirm()}
                className={`${CTA_DANGER_SOLID} flex-1`}
              >
                {confirm.kind === "reset" ? "Reset" : "Delete"}
              </button>
              <button
                type="button"
                onClick={() => setConfirm(null)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Keep it
              </button>
            </div>
          }
        >
          <p className="text-ui-secondary text-ui-muted mb-4">
            {confirm.kind === "reset"
              ? `Reset "${confirm.template.name}" back to the built-in original? Your saved version goes away.`
              : `Delete "${confirm.template.name}" for good?`}
          </p>
        </Sheet>
      )}
    </div>
  );
}
