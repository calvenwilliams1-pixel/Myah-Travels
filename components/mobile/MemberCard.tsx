"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { ArrowRight, Check } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export interface MemberCardData {
  id: number;
  name: string | null;
  email: string;
  status: string; // "active" | "banned"
  link: { lastSentAt: string | null; openedAt: string | null; hasLink: boolean };
  lastVisitedAt: string | null;
  documentsOpened: number;
  documentsTotal: number;
  itineraryUpdatedSinceView: boolean;
  /** ISO timestamp of the member's last offline-ready report, if any. */
  offlineReadyAt: string | null;
  /** Client-book record for this traveller, when one exists. */
  personId?: number | null;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

function fmtAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return fmtDate(iso);
}

export function memberStateLabel(m: MemberCardData): string {
  if (m.status === "banned") return "Paused";
  if (m.link.openedAt) return `Opened ${fmtAgo(m.link.openedAt)}`;
  if (m.link.hasLink && m.link.lastSentAt) return `Sent ${fmtAgo(m.link.lastSentAt)}`;
  return "Not sent yet";
}

export default function MemberCard({
  portalId,
  member,
  onChanged,
}: {
  portalId: number;
  member: MemberCardData;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmResend, setConfirmResend] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const displayName = member.name || member.email;
  const paused = member.status === "banned";

  async function post(path: string): Promise<{ ok: boolean; data: any }> {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, data };
  }

  async function send() {
    setBusy(true);
    setError(null);
    setNotice(null);
    setConfirmResend(false);
    try {
      const { ok, data } = await post(
        `/api/m/portals/${portalId}/members/${member.id}/send`
      );
      if (ok && data?.invite?.status === "sent") {
        setNotice("Link sent.");
        onChanged();
      } else if (data?.invite?.status === "cooldown") {
        setCooldown(data.invite.retryAfterSeconds ?? 60);
        setNotice("A link just went out. Give it a moment before resending.");
      } else if (data?.invite?.status === "suppressed") {
        setError("That email address can't receive mail. Check the spelling.");
      } else {
        setError(data?.error?.message ?? "Not sure this went out. Check before resending.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function setPaused(next: boolean) {
    setBusy(true);
    setError(null);
    setConfirmPause(false);
    try {
      const { ok, data } = await post(
        `/api/m/portals/${portalId}/members/${member.id}/${next ? "pause" : "resume"}`
      );
      if (ok) {
        if (next) {
          setNotice("Access paused.");
        } else if (data?.invite?.status === "sent") {
          setNotice("Access resumed. A new sign-in link is on its way.");
        } else if (data?.invite?.status === "cooldown") {
          setNotice("Access resumed. A link just went out.");
        } else if (data?.invite?.status === "suppressed") {
          setError("Access resumed, but that email address can't receive mail. Check the spelling.");
        } else {
          setNotice("Access resumed. The link didn't go out — use Resend link.");
        }
        onChanged();
      } else {
        setError(data?.error?.message ?? "Couldn't do that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember() {
    setBusy(true);
    setError(null);
    setConfirmRemove(false);
    try {
      const { ok, data } = await post(
        `/api/m/portals/${portalId}/members/${member.id}/remove`
      );
      if (ok) {
        onChanged();
      } else {
        setError(data?.error?.message ?? "Couldn't remove them. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-sans font-medium text-ui-text truncate">{displayName}</p>
          {member.name && (
            <p className="font-sans text-ui-secondary text-ui-muted break-all">{member.email}</p>
          )}
        </div>
        <Chip
          tone={
            (paused
              ? "danger"
              : member.link.openedAt
                ? "success"
                : member.link.hasLink
                  ? "warning"
                  : "neutral") as ChipTone
          }
          dot
          className="shrink-0"
        >
          {memberStateLabel(member)}
        </Chip>
      </div>

      {!paused && (member.lastVisitedAt || member.documentsOpened > 0 || member.itineraryUpdatedSinceView || member.offlineReadyAt) && (
        <div className="text-ui-caption text-ui-muted mt-1 space-y-1">
          {member.lastVisitedAt && <p>Last visited {fmtDate(member.lastVisitedAt)}</p>}
          {member.offlineReadyAt && (
            <p>
              Offline ready <Icon icon={Check} size={14} className="inline" /> ·{" "}
              {fmtDate(member.offlineReadyAt)}
            </p>
          )}
          {member.documentsTotal > 0 && (
            <p>
              Opened {member.documentsOpened} of {member.documentsTotal}{" "}
              {member.documentsTotal === 1 ? "document" : "documents"}
            </p>
          )}
          {member.itineraryUpdatedSinceView && <p>Itinerary updated since they last looked</p>}
        </div>
      )}

      {notice && <p className="text-ui-secondary text-ui-success mt-2">{notice}</p>}
      {error && <p className="text-ui-secondary text-ui-danger mt-2">{error}</p>}

      {confirmResend ? (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2 mt-3">
          <p className="text-ui-secondary text-ui-warning mb-2">
            {displayName} already has a link
            {member.link.lastSentAt ? ` from ${fmtAgo(member.link.lastSentAt)}` : ""}. A new
            one makes the old one stop working.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={send}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Send anyway
            </button>
            <button
              type="button"
              onClick={() => setConfirmResend(false)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Keep old link
            </button>
          </div>
        </div>
      ) : confirmRemove ? (
        <div className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 px-3 py-2 mt-3">
          <p className="text-ui-secondary text-red-900 mb-2">
            Remove {displayName} from this trip? Their links stop working
            right away and they lose access to this portal. You can add them
            back later.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={removeMember}
              className="rounded-ui bg-danger text-white text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Remove traveller
            </button>
            <button
              type="button"
              onClick={() => setConfirmRemove(false)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : confirmPause ? (
        <div className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 px-3 py-2 mt-3">
          <p className="text-ui-secondary text-red-900 mb-2">
            Pause {displayName}'s access? Their links stop working right away.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPaused(true)}
              className="rounded-ui bg-danger text-white text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Pause access
            </button>
            <button
              type="button"
              onClick={() => setConfirmPause(false)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
        <div className="flex gap-2 mt-3">
          {paused ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPaused(false)}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Resume access
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemove(true)}
                className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-danger disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Remove
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy || cooldown > 0}
                onClick={() => (member.link.hasLink ? setConfirmResend(true) : send())}
                className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {busy
                  ? "Sending…"
                  : cooldown > 0
                    ? `Resend in ${cooldown}s`
                    : member.link.hasLink
                      ? "Resend link"
                      : "Send access link"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmPause(true)}
                className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Pause
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemove(true)}
                className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-danger disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Remove
              </button>
            </>
          )}
        </div>
        {paused && (
          <p className="text-ui-caption text-ui-muted mt-1">
            They'll get a new sign-in link
          </p>
        )}
        </>
      )}

      {member.personId != null && (
        <p className="mt-2">
          <Link
            href={`/m/people/${member.personId}`}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Client notes <Icon icon={ArrowRight} size={16} />
          </Link>
        </p>
      )}
    </div>
  );
}
