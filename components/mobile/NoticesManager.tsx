"use client";

import React, { useEffect, useRef, useState } from "react";
import { Megaphone, X } from "lucide-react";
import type { MobileNotice } from "@/lib/mobile-api/notices";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Field, INPUT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY } from "@/components/ui/cta-classes";

/**
 * Notices manager (phone). A notice is a short plain-text
 * announcement at the top of the client wall. Emailing travellers
 * is opt-in per post and OFF by default — the toggle says exactly
 * how many people would get it. Edits never re-email.
 *
 * Auto-expire is preset-only (guardrailed, no freeform dates): the
 * notice comes off the wall on its own after the chosen stretch.
 * Urgent implies email on first post — the toggle turns the email
 * switch on and the mail goes out with attention copy.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

type ExpiryPreset = "never" | "1d" | "3d" | "1w" | "2w" | "1m" | "keep";

const EXPIRY_PRESETS: { key: Exclude<ExpiryPreset, "keep">; label: string; ms: number | null }[] = [
  { key: "never", label: "Never", ms: null },
  { key: "1d", label: "1 day", ms: DAY_MS },
  { key: "3d", label: "3 days", ms: 3 * DAY_MS },
  { key: "1w", label: "1 week", ms: 7 * DAY_MS },
  { key: "2w", label: "2 weeks", ms: 14 * DAY_MS },
  { key: "1m", label: "1 month", ms: 30 * DAY_MS },
];

/** Which preset an existing notice's expiry matches (from posting). */
function presetForNotice(notice: MobileNotice): ExpiryPreset {
  if (!notice.expiresAt) return "never";
  const created = new Date(
    notice.createdAt.includes("T") ? notice.createdAt : `${notice.createdAt.replace(" ", "T")}Z`
  ).getTime();
  const expires = new Date(notice.expiresAt).getTime();
  if (Number.isNaN(created) || Number.isNaN(expires)) return "keep";
  const diff = expires - created;
  for (const p of EXPIRY_PRESETS) {
    if (p.ms !== null && Math.abs(diff - p.ms) <= DAY_MS / 2) return p.key;
  }
  return "keep";
}

function fmtDate(iso: string): string {
  const normalized = iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

interface SheetState {
  mode: "create" | "edit";
  noticeId?: number;
  title: string;
  content: string;
  isPinned: boolean;
  emailTravellers: boolean;
  isUrgent: boolean;
  isGlobalAnnouncement: boolean;
  expiryPreset: ExpiryPreset;
  /** Posting time for edit mode — presets count from here. */
  createdAt: string | null;
  /** Stored expiry for edit mode (shown when preset is "keep"). */
  currentExpiresAt: string | null;
  /** One key per form session — retries replay instead of duplicating. */
  idempotencyKey: string;
}

export default function NoticesManager({
  portalId,
  initialNotices,
  memberCount,
  globalMemberCount = 0,
}: {
  portalId: number;
  initialNotices: MobileNotice[];
  memberCount: number;
  globalMemberCount?: number;
}) {
  const [notices, setNotices] = useState<MobileNotice[]>(initialNotices);
  const [newNoticeId, setNewNoticeId] = useState<number | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [toast, setToast] = useState<{ noticeId: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Back button closes the sheet (same pattern as the wall picker).
  useEffect(() => {
    if (!sheet) return;
    const onPop = () => setSheet(null);
    window.history.pushState({ noticeSheet: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [sheet]);

  function closeSheet() {
    if (window.history.state?.noticeSheet) window.history.back();
    else setSheet(null);
  }

  async function refetch() {
    try {
      const res = await fetch(`/api/m/portals/${portalId}/notices`);
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.notices)) setNotices(data.notices);
    } catch {
      // ignore
    }
  }

  function openCreate() {
    setError(null);
    setSheet({
      mode: "create",
      title: "",
      content: "",
      isPinned: false,
      emailTravellers: false,
      isUrgent: false,
      isGlobalAnnouncement: false,
      expiryPreset: "never",
      createdAt: null,
      currentExpiresAt: null,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function openEdit(notice: MobileNotice) {
    setError(null);
    setSheet({
      mode: "edit",
      noticeId: notice.id,
      title: notice.title,
      content: notice.content,
      isPinned: notice.isPinned,
      emailTravellers: false,
      isUrgent: notice.isUrgent,
      isGlobalAnnouncement: notice.isGlobalAnnouncement,
      expiryPreset: presetForNotice(notice),
      createdAt: notice.createdAt,
      currentExpiresAt: notice.expiresAt,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  /** The expiry the current sheet selection produces, if any. */
  function sheetExpiresAt(s: SheetState): string | null | undefined {
    if (s.expiryPreset === "keep") return undefined; // leave stored value alone
    if (s.expiryPreset === "never") return null;
    const preset = EXPIRY_PRESETS.find((p) => p.key === s.expiryPreset);
    if (!preset?.ms) return null;
    const base =
      s.mode === "edit" && s.createdAt
        ? new Date(
            s.createdAt.includes("T") ? s.createdAt : `${s.createdAt.replace(" ", "T")}Z`
          ).getTime()
        : Date.now();
    return new Date(base + preset.ms).toISOString();
  }

  async function save() {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    try {
      const isCreate = sheet.mode === "create";
      const url = isCreate
        ? `/api/m/portals/${portalId}/notices`
        : `/api/m/portals/${portalId}/notices/${sheet.noticeId}`;
      const expiresAt = sheetExpiresAt(sheet);
      const body = isCreate
        ? {
            title: sheet.title,
            content: sheet.content,
            isPinned: sheet.isPinned,
            emailTravellers: sheet.emailTravellers,
            isUrgent: sheet.isUrgent,
            isGlobalAnnouncement: sheet.isGlobalAnnouncement,
            expiresAt: expiresAt ?? null,
          }
        : {
            title: sheet.title,
            content: sheet.content,
            isPinned: sheet.isPinned,
            isUrgent: sheet.isUrgent,
            isGlobalAnnouncement: sheet.isGlobalAnnouncement,
            ...(expiresAt !== undefined ? { expiresAt } : {}),
          };
      const res = await mutationFetch(url, {
        method: isCreate ? "POST" : "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": sheet.idempotencyKey,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        const newId = (data?.notice as { id?: number } | undefined)?.id;
        if (isCreate && typeof newId === "number") {
          setNewNoticeId(newId);
          setTimeout(() => setNewNoticeId(null), 1600);
        }
        closeSheet();
        void refetch();
      } else {
        setError(data?.error?.message ?? "Couldn't save. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function togglePin(notice: MobileNotice) {
    const next = !notice.isPinned;
    setNotices((prev) =>
      prev
        .map((n) => (n.id === notice.id ? { ...n, isPinned: next } : n))
        .sort((a, b) =>
          a.isPinned === b.isPinned
            ? b.createdAt.localeCompare(a.createdAt)
            : a.isPinned
              ? -1
              : 1
        )
    );
    try {
      const res = await mutationFetch(`/api/m/portals/${portalId}/notices/${notice.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ isPinned: next }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't save. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function remove(notice: MobileNotice) {
    setNotices((prev) => prev.filter((n) => n.id !== notice.id));
    try {
      const res = await mutationFetch(`/api/m/portals/${portalId}/notices/${notice.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ noticeId: notice.id, label: notice.title });
        toastTimer.current = setTimeout(() => setToast(null), 8000);
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't delete it. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function bringBack(noticeId: number) {
    setToast(null);
    try {
      const res = await mutationFetch(`/api/m/portals/${portalId}/notices/${noticeId}/restore`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) void refetch();
      else setError("That notice can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={openCreate}
        className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 mb-4"
      >
        + New notice
      </button>

      {error && (
        <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {notices.length === 0 && (
        <EmptyState
          icon={Megaphone}
          title="No notices yet. Notices show at the top of the client wall — good for meeting times, changes, and reminders."
        />
      )}

      {notices.map((notice) => (
        <div
          key={notice.id}
          className={`rounded-ui-lg bg-surface border p-3 mb-2 shadow-card ${
            notice.isPinned ? "border-primary/40 border-l-4 border-l-primary" : "border-ui-border"
          } ${notice.isExpired ? "opacity-70" : ""} ${notice.id === newNoticeId ? "animate-new-item" : ""}`}
        >
          <div className="flex items-baseline gap-2">
            {notice.isPinned && (
              <Chip tone="brand" dot className="shrink-0">
                Pinned
              </Chip>
            )}
            {notice.isGlobalAnnouncement && (
              <Chip tone="brand" className="shrink-0">
                Every trip
              </Chip>
            )}
            {notice.isUrgent && (
              <Chip tone="warning" dot className="shrink-0">
                Important
              </Chip>
            )}
            <p className="flex-1 min-w-0 font-sans text-ui-secondary font-medium text-ui-text truncate">
              {notice.title}
            </p>
            <span className="text-ui-caption text-ui-muted shrink-0">{fmtDate(notice.createdAt)}</span>
          </div>
          <p className="mt-1 text-ui-secondary text-ui-muted line-clamp-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {notice.content}
          </p>
          {notice.isExpired ? (
            <p className="mt-1 text-ui-caption font-medium text-amber-700">
              Expired — travellers can&apos;t see this
            </p>
          ) : notice.expiresAt ? (
            <p className="mt-1 text-ui-caption text-ui-muted">
              Comes down {fmtDate(notice.expiresAt)}
            </p>
          ) : null}
          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => openEdit(notice)}
              className="flex-1 rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void togglePin(notice)}
              className="flex-1 rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {notice.isPinned ? "Unpin" : "Pin to top"}
            </button>
            <button
              type="button"
              onClick={() => void remove(notice)}
              className="rounded-ui border border-ui-danger/30 bg-surface text-ui-danger text-ui-secondary font-medium px-3 py-2 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              aria-label="Delete notice"
            >
              Delete
            </button>
          </div>
        </div>
      ))}

      {/* Create / edit sheet */}
      {sheet && (
        <Sheet
          title={sheet.mode === "create" ? "New notice" : "Edit notice"}
          trailing={<IconButton icon={X} label="Close" onClick={closeSheet} className="-mr-2" />}
          footer={
            <button
              type="button"
              disabled={busy || !sheet.title.trim() || !sheet.content.trim()}
              onClick={() => void save()}
              className={CTA_PRIMARY}
            >
              {busy
                ? "Saving…"
                : sheet.mode === "edit"
                  ? "Save changes"
                  : sheet.emailTravellers &&
                      (sheet.isGlobalAnnouncement ? globalMemberCount : memberCount) > 0
                    ? "Post and email"
                    : "Post notice"}
            </button>
          }
        >

            {error && (
              <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
                {error}
              </p>
            )}

            <Field label="Title" htmlFor="notice-title" className="mb-3">
              <input
                id="notice-title"
                type="text"
                value={sheet.title}
                onChange={(e) => setSheet({ ...sheet, title: e.target.value })}
                placeholder="e.g. Airport meeting point changed"
                className={INPUT_CLASSES}
              />
            </Field>

            <Field label="Notice" htmlFor="notice-content" className="mb-3">
              <textarea
                id="notice-content"
                value={sheet.content}
                onChange={(e) => setSheet({ ...sheet, content: e.target.value })}
                placeholder="Write it the way you'd say it…"
                rows={5}
                className={TEXTAREA_CLASSES}
              />
            </Field>

            <button
              type="button"
              onClick={() => setSheet({ ...sheet, isPinned: !sheet.isPinned })}
              aria-pressed={sheet.isPinned}
              className="flex w-full items-center justify-between rounded-ui border border-ui-border-strong px-3 py-3 font-sans text-ui-body text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            >
              <span className="text-left">
                <span className="block font-sans text-ui-secondary font-medium text-ui-text">Pin to top</span>
                <span className="block text-ui-caption text-ui-muted">
                  Pinned notices stay first and always show in full.
                </span>
              </span>
              <span
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  sheet.isPinned ? "bg-primary" : "bg-gray-300"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${
                    sheet.isPinned ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !sheet.isUrgent;
                setSheet({
                  ...sheet,
                  isUrgent: next,
                  // Urgent implies email on first post.
                  emailTravellers: next ? true : sheet.emailTravellers,
                });
              }}
              aria-pressed={sheet.isUrgent}
              className="flex w-full items-center justify-between rounded-ui border border-ui-border-strong px-3 py-3 font-sans text-ui-body text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            >
              <span className="text-left">
                <span className="block font-sans text-ui-secondary font-medium text-ui-text">Mark as urgent</span>
                <span className="block text-ui-caption text-ui-muted">
                  {sheet.mode === "create"
                    ? "Emails travellers right away and marks it Important on the wall."
                    : "Shows as Important on the wall. Email only goes out when a notice is first posted."}
                </span>
              </span>
              <span
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  sheet.isUrgent ? "bg-primary" : "bg-gray-300"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${
                    sheet.isUrgent ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </span>
            </button>

            <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">Take this down after</p>
            <div className="flex flex-wrap gap-2 mb-1" role="group" aria-label="Take this down after">
              {EXPIRY_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setSheet({ ...sheet, expiryPreset: p.key })}
                  aria-pressed={sheet.expiryPreset === p.key}
                  className={`min-h-11 rounded-full border px-4 text-ui-secondary font-medium ${
                    sheet.expiryPreset === p.key
                      ? "border-primary bg-primary text-[var(--color-on-primary)]"
                      : "border-ui-border-strong bg-surface text-ui-text"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <p className="text-ui-caption text-ui-muted mb-3">
              {sheet.expiryPreset === "keep" && sheet.currentExpiresAt
                ? `Comes down ${fmtDate(sheet.currentExpiresAt)} — tap a length to change it.`
                : sheet.expiryPreset === "never"
                  ? "It stays on the wall until you delete it."
                  : `It will come off the wall on ${fmtDate(sheetExpiresAt(sheet) ?? "")}.`}
            </p>

            <button
              type="button"
              onClick={() =>
                setSheet({ ...sheet, isGlobalAnnouncement: !sheet.isGlobalAnnouncement })
              }
              aria-pressed={sheet.isGlobalAnnouncement}
              className="flex w-full items-center justify-between rounded-ui border border-ui-border-strong px-3 py-3 font-sans text-ui-body text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
            >
              <span className="text-left">
                <span className="block font-sans text-ui-secondary font-medium text-ui-text">
                  Show on every trip
                </span>
                <span className="block text-ui-caption text-ui-muted">
                  This notice shows on every trip&apos;s wall, not just this one.
                </span>
              </span>
              <span
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  sheet.isGlobalAnnouncement ? "bg-primary" : "bg-gray-300"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${
                    sheet.isGlobalAnnouncement ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </span>
            </button>

            {sheet.mode === "create" &&
              (sheet.isGlobalAnnouncement ? globalMemberCount : memberCount) > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next = !sheet.emailTravellers;
                  setSheet({
                    ...sheet,
                    emailTravellers: next,
                    // Turning email off also turns urgent off.
                    isUrgent: next ? sheet.isUrgent : false,
                  });
                }}
                aria-pressed={sheet.emailTravellers}
                className="flex w-full items-center justify-between rounded-ui border border-ui-border-strong px-3 py-3 font-sans text-ui-body text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary mb-3"
              >
                <span className="text-left">
                  <span className="block font-sans text-ui-secondary font-medium text-ui-text">
                    Email travellers
                  </span>
                  <span className="block text-ui-caption text-ui-muted">
                    {sheet.isGlobalAnnouncement
                      ? `This will email ${globalMemberCount} ${globalMemberCount === 1 ? "traveller" : "travellers"} across all trips.`
                      : `This will email ${memberCount} ${memberCount === 1 ? "traveller" : "travellers"}.`}
                  </span>
                </span>
                <span
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    sheet.emailTravellers ? "bg-primary" : "bg-gray-300"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${
                      sheet.emailTravellers ? "left-[22px]" : "left-0.5"
                    }`}
                  />
                </span>
              </button>
            )}

        </Sheet>
      )}

      {/* Undo toast */}
      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
          <div className="rounded-ui-lg bg-ui-text text-white px-4 py-3 flex items-center justify-between shadow-raise font-sans">
            <span className="text-ui-secondary truncate">Deleted “{toast.label}”</span>
            <button
              type="button"
              onClick={() => void bringBack(toast.noticeId)}
              className="text-ui-secondary font-semibold text-white underline px-2 shrink-0 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
