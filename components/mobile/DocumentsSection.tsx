"use client";

import React, { useRef, useState } from "react";
import { FileText, Minus, Plus } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { useRouter } from "next/navigation";
import { compressImage } from "./imageCompress";
import { Icon } from "@/components/ui/Icon";

export interface DocumentCardData {
  id: number;
  title: string;
  fileName: string | null;
  fileType: string | null;
  filePath: string;
  uploadedAt: string | null;
}

export interface RemovedDoc {
  tombstoneId: number;
  label: string;
  removedAt: string | null;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

const ID_FILENAME_RE = /(passport|licen[cs]e|driver|health.?card|\bsin\b|\bid\b)/i;

export default function DocumentsSection({
  portalId,
  documents,
  removed,
}: {
  portalId: number;
  documents: DocumentCardData[];
  removed: RemovedDoc[];
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [idWarning, setIdWarning] = useState<File | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [toast, setToast] = useState<{ tombstoneId: number; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function upload(file: File, acknowledgeNotId = false) {
    setUploading(true);
    setError(null);
    setNotice(null);
    setIdWarning(null);
    try {
      const prepared = await compressImage(file);
      const form = new FormData();
      form.set("file", prepared);
      if (acknowledgeNotId) form.set("acknowledgeNotId", "true");
      const res = await fetchWithUploadRetry(`/api/m/portals/${portalId}/documents`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201) {
        setNotice("Document added.");
        router.refresh();
      } else if (data?.error?.code === "policy_blocked") {
        setIdWarning(file);
      } else {
        setError(data?.error?.message ?? "Couldn't upload that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(doc: DocumentCardData) {
    setError(null);
    try {
      const res = await fetch(`/api/m/portals/${portalId}/documents/${doc.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        if (data?.tombstoneId) {
          if (toastTimer.current) clearTimeout(toastTimer.current);
          setToast({ tombstoneId: data.tombstoneId, label: `Removed "${doc.title}"` });
          toastTimer.current = setTimeout(() => setToast(null), 8000);
        }
        router.refresh();
      } else {
        setError(data?.error?.message ?? "Couldn't remove it. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  async function bringBack(tombstoneId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/m/undo/${tombstoneId}`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) router.refresh();
      else setError("That can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-sans text-ui-row font-semibold text-ui-text">Private documents — travellers can&apos;t see these ({documents.length})</h2>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] disabled:opacity-50 min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0"
        >
          {uploading ? "Uploading…" : (<><Icon icon={Plus} size={16} /> Add</>)}
        </button>
      </div>
      <p className="text-ui-caption text-ui-muted mb-3">
        Confirmations and vouchers go here. Passports and ID stay out — clients keep those
        themselves. Want travellers to see something? Put it on the Wall instead.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (ID_FILENAME_RE.test(f.name)) setIdWarning(f);
          else upload(f);
        }}
      />

      {idWarning && (
        <div className="rounded-ui bg-ui-warning-bg border border-ui-warning/30 px-3 py-2 mb-3">
          <p className="text-ui-secondary text-ui-warning mb-2">
            "{idWarning.name}" looks like an ID document. Those don't belong here. If it
            isn't one, you can upload it anyway.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => upload(idWarning, true)}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium px-3 py-2 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Upload anyway
            </button>
            <button
              type="button"
              onClick={() => setIdWarning(null)}
              className="rounded-ui border border-ui-border-strong bg-surface text-ui-secondary font-medium px-3 py-2 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {notice && <p className="text-ui-secondary text-ui-success mb-2">{notice}</p>}
      {error && <p className="text-ui-secondary text-ui-danger mb-2">{error}</p>}

      {documents.length === 0 ? (
        <EmptyState size="sm" icon={FileText} tone="stone" title="No documents yet" body="Add confirmations and vouchers here." />
      ) : (
        <div className="space-y-2">
          {documents.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between bg-surface border border-ui-border rounded-ui px-3 py-2 shadow-card"
            >
              <a
                href={`/api/uploads/${d.filePath}`}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex items-center gap-3 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={FileText} size={18} className="text-ui-subtle shrink-0" />
                <span className="min-w-0">
                  <span className="block font-sans text-ui-secondary font-medium text-ui-text truncate">{d.title}</span>
                  <span className="block font-sans text-ui-caption text-ui-muted">{fmtDate(d.uploadedAt)}</span>
                </span>
              </a>
              <button
                type="button"
                onClick={() => remove(d)}
                className="font-sans text-ui-secondary font-medium text-ui-danger ml-3 shrink-0 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {removed.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowRemoved((v) => !v)}
            className="font-sans text-ui-secondary font-medium text-ui-muted min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {showRemoved ? <Icon icon={Minus} size={16} /> : <Icon icon={Plus} size={16} />} Recently removed ({removed.length})
          </button>
          {showRemoved && (
            <div className="space-y-2 mt-2">
              {removed.map((r) => (
                <div
                  key={r.tombstoneId}
                  className="flex items-center justify-between bg-canvas border border-ui-border rounded-ui px-3 py-2"
                >
                  <span className="text-ui-secondary text-ui-text">{r.label}</span>
                  <button
                    type="button"
                    onClick={() => bringBack(r.tombstoneId)}
                    className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] ml-3 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    Bring back
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-ui bg-ui-text text-white px-4 py-3 shadow-raise">
          <span className="text-ui-secondary">{toast.label}</span>
          <button
            type="button"
            onClick={() => bringBack(toast.tombstoneId)}
            className="text-ui-secondary font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
