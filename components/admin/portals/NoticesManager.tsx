"use client";

import React, { useRef, useState } from "react";
import { Megaphone } from "lucide-react";
import type { MobileNotice } from "@/lib/mobile-api/notices";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { EmptyState } from "@/components/ui/EmptyState";

/**
 * Notices manager (desktop, parity pass 2026-12-01): the phone
 * manager's twin — same words, same rules. A notice is a short
 * plain-text announcement at the top of the client wall. Emailing
 * travellers is opt-in per post and OFF by default; the toggle says
 * exactly how many people would get it. Edits never re-email.
 * Auto-expire is preset-only (guardrailed, no freeform dates).
 * Urgent implies email on first post.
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

interface FormState {
  mode: "create" | "edit";
  noticeId?: number;
  title: string;
  content: string;
  isPinned: boolean;
  emailTravellers: boolean;
  isUrgent: boolean;
  isGlobalAnnouncement: boolean;
  expiryPreset: ExpiryPreset;
  createdAt: string | null;
  currentExpiresAt: string | null;
  idempotencyKey: string;
}

function Toggle({
  label,
  hint,
  on,
  onToggle,
}: {
  label: string;
  hint: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className="flex w-full items-center justify-between rounded-lg border border-gray-300 px-3 py-3 text-left"
    >
      <span>
        <span className="block text-sm font-medium text-gray-800">{label}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          on ? "bg-primary" : "bg-gray-300"
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            on ? "left-[22px]" : "left-0.5"
          }`}
        />
      </span>
    </button>
  );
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
  const [form, setForm] = useState<FormState | null>(null);
  const [toast, setToast] = useState<{ noticeId: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function refetch() {
    try {
      const res = await fetch(`/api/portal/${portalId}/notices`);
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.notices)) setNotices(data.notices);
    } catch {
      // ignore
    }
  }

  function openCreate() {
    setError(null);
    setForm({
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
    setForm({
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

  function formExpiresAt(f: FormState): string | null | undefined {
    if (f.expiryPreset === "keep") return undefined;
    if (f.expiryPreset === "never") return null;
    const preset = EXPIRY_PRESETS.find((p) => p.key === f.expiryPreset);
    if (!preset?.ms) return null;
    const base =
      f.mode === "edit" && f.createdAt
        ? new Date(
            f.createdAt.includes("T") ? f.createdAt : `${f.createdAt.replace(" ", "T")}Z`
          ).getTime()
        : Date.now();
    return new Date(base + preset.ms).toISOString();
  }

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const isCreate = form.mode === "create";
      const url = isCreate
        ? `/api/portal/${portalId}/notices`
        : `/api/portal/${portalId}/notices/${form.noticeId}`;
      const expiresAt = formExpiresAt(form);
      const body = isCreate
        ? {
            title: form.title,
            content: form.content,
            isPinned: form.isPinned,
            emailTravellers: form.emailTravellers,
            isUrgent: form.isUrgent,
            isGlobalAnnouncement: form.isGlobalAnnouncement,
            expiresAt: expiresAt ?? null,
          }
        : {
            title: form.title,
            content: form.content,
            isPinned: form.isPinned,
            isUrgent: form.isUrgent,
            isGlobalAnnouncement: form.isGlobalAnnouncement,
            ...(expiresAt !== undefined ? { expiresAt } : {}),
          };
      const res = await fetch(url, {
        method: isCreate ? "POST" : "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": form.idempotencyKey,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setForm(null);
        void refetch();
      } else {
        setError(data?.error ?? "Couldn't save. Try again.");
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
      const res = await fetch(`/api/portal/${portalId}/notices/${notice.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ isPinned: next }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? "Couldn't save. Try again.");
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
      const res = await fetch(`/api/portal/${portalId}/notices/${notice.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ noticeId: notice.id, label: notice.title });
        toastTimer.current = setTimeout(() => setToast(null), 8000);
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? "Couldn't delete it. Try again.");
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
      const res = await fetch(`/api/portal/${portalId}/notices/${noticeId}/restore`, {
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
      <Button onClick={openCreate} className="mb-4">
        + New notice
      </Button>

      {error && (
        <p className="rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 mb-3">
          {error}
        </p>
      )}

      {notices.length === 0 && (
        <EmptyState
          icon={Megaphone}
          title="No notices yet. Notices show at the top of the client wall — good for meeting times, changes, and reminders."
        />
      )}

      <div className="space-y-2">
        {notices.map((notice) => (
          <div
            key={notice.id}
            className={`rounded-lg border p-3 ${
              notice.isPinned ? "border-primary/40 border-l-4 border-l-primary" : "border-gray-200"
            } ${notice.isExpired ? "opacity-70" : ""}`}
          >
            <div className="flex items-baseline gap-2">
              {notice.isPinned && (
                <span className="shrink-0 text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
                  Pinned
                </span>
              )}
              {notice.isUrgent && (
                <span className="shrink-0 text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                  Important
                </span>
              )}
              {notice.isGlobalAnnouncement && (
                <span className="shrink-0 text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-medium">
                  Every trip
                </span>
              )}
              <p className="flex-1 min-w-0 font-medium truncate">{notice.title}</p>
              <span className="text-xs text-gray-500 shrink-0">{fmtDate(notice.createdAt)}</span>
            </div>
            <p className="mt-1 text-sm text-gray-600 line-clamp-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {notice.content}
            </p>
            {notice.isExpired ? (
              <p className="mt-1 text-xs font-medium text-amber-700">
                Expired — travellers can&apos;t see this
              </p>
            ) : notice.expiresAt ? (
              <p className="mt-1 text-xs text-gray-500">
                Comes down {fmtDate(notice.expiresAt)}
              </p>
            ) : null}
            <div className="flex items-center gap-2 mt-3">
              <Button variant="secondary" onClick={() => openEdit(notice)}>
                Edit
              </Button>
              <Button variant="secondary" onClick={() => void togglePin(notice)}>
                {notice.isPinned ? "Unpin" : "Pin to top"}
              </Button>
              <button
                type="button"
                onClick={() => void remove(notice)}
                className="text-red-500 hover:text-red-700 text-sm px-2"
                aria-label="Delete notice"
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-6 max-w-md w-full max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4">
              {form.mode === "create" ? "New notice" : "Edit notice"}
            </h3>

            {error && (
              <p className="rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 mb-3">
                {error}
              </p>
            )}

            <div className="space-y-3">
              <Input
                label="Title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Airport meeting point changed"
              />

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="notice-content">
                  Notice
                </label>
                <textarea
                  id="notice-content"
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="Write it the way you'd say it…"
                  rows={5}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-primary focus:outline-none"
                />
              </div>

              <Toggle
                label="Pin to top"
                hint="Pinned notices stay first and always show in full."
                on={form.isPinned}
                onToggle={() => setForm({ ...form, isPinned: !form.isPinned })}
              />

              <Toggle
                label="Mark as urgent"
                hint={
                  form.mode === "create"
                    ? "Emails travellers right away and marks it Important on the wall."
                    : "Shows as Important on the wall. Email only goes out when a notice is first posted."
                }
                on={form.isUrgent}
                onToggle={() => {
                  const next = !form.isUrgent;
                  setForm({
                    ...form,
                    isUrgent: next,
                    emailTravellers: next ? true : form.emailTravellers,
                  });
                }}
              />

              <div>
                <p className="text-sm font-medium text-gray-700 mb-1">Take this down after</p>
                <div className="flex flex-wrap gap-2 mb-1" role="group" aria-label="Take this down after">
                  {EXPIRY_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setForm({ ...form, expiryPreset: p.key })}
                      aria-pressed={form.expiryPreset === p.key}
                      className={`rounded-full border px-4 py-1.5 text-sm font-medium ${
                        form.expiryPreset === p.key
                          ? "border-primary bg-primary text-white"
                          : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-500">
                  {form.expiryPreset === "keep" && form.currentExpiresAt
                    ? `Comes down ${fmtDate(form.currentExpiresAt)} — tap a length to change it.`
                    : form.expiryPreset === "never"
                      ? "It stays on the wall until you delete it."
                      : `It will come off the wall on ${fmtDate(formExpiresAt(form) ?? "")}.`}
                </p>
              </div>

              <Toggle
                label="Show on every trip"
                hint="This notice shows on every trip's wall, not just this one."
                on={form.isGlobalAnnouncement}
                onToggle={() =>
                  setForm({ ...form, isGlobalAnnouncement: !form.isGlobalAnnouncement })
                }
              />

              {form.mode === "create" &&
                (form.isGlobalAnnouncement ? globalMemberCount : memberCount) > 0 && (
                <Toggle
                  label="Email travellers"
                  hint={
                    form.isGlobalAnnouncement
                      ? `This will email ${globalMemberCount} ${globalMemberCount === 1 ? "traveller" : "travellers"} across all trips.`
                      : `This will email ${memberCount} ${memberCount === 1 ? "traveller" : "travellers"}.`
                  }
                  on={form.emailTravellers}
                  onToggle={() => {
                    const next = !form.emailTravellers;
                    setForm({
                      ...form,
                      emailTravellers: next,
                      isUrgent: next ? form.isUrgent : false,
                    });
                  }}
                />
              )}
            </div>

            <div className="flex gap-3 justify-end mt-5">
              <Button variant="ghost" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => void save()}
                disabled={busy || !form.title.trim() || !form.content.trim()}
              >
                {busy
                  ? "Saving…"
                  : form.mode === "edit"
                    ? "Save changes"
                    : form.emailTravellers &&
                        (form.isGlobalAnnouncement ? globalMemberCount : memberCount) > 0
                      ? "Post and email"
                      : "Post notice"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50">
          <div className="rounded-lg bg-gray-800 text-white px-4 py-3 flex items-center gap-3 shadow-lg">
            <span className="text-sm truncate max-w-xs">Deleted “{toast.label}”</span>
            <button
              type="button"
              onClick={() => void bringBack(toast.noticeId)}
              className="text-sm font-semibold text-white underline shrink-0"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
