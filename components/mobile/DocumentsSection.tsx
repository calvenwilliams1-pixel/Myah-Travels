"use client";

import React, { useRef, useState } from "react";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { useRouter } from "next/navigation";
import { compressImage } from "./imageCompress";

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
        <h2 className="font-semibold">Private documents — travellers can&apos;t see these ({documents.length})</h2>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          className="text-sm font-medium text-primary disabled:opacity-50"
        >
          {uploading ? "Uploading…" : "+ Add"}
        </button>
      </div>
      <p className="text-xs text-gray-500 mb-3">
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
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 mb-3">
          <p className="text-sm text-amber-900 mb-2">
            "{idWarning.name}" looks like an ID document. Those don't belong here. If it
            isn't one, you can upload it anyway.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => upload(idWarning, true)}
              className="rounded-lg bg-primary text-white text-sm font-medium px-3 py-2 disabled:opacity-50"
            >
              Upload anyway
            </button>
            <button
              type="button"
              onClick={() => setIdWarning(null)}
              className="rounded-lg border border-gray-300 text-sm font-medium px-3 py-2"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {notice && <p className="text-sm text-green-700 mb-2">{notice}</p>}
      {error && <p className="text-sm text-red-700 mb-2">{error}</p>}

      {documents.length === 0 ? (
        <p className="text-sm text-gray-500">No documents yet.</p>
      ) : (
        <div className="space-y-2">
          {documents.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between bg-white border border-gray-200 rounded-lg px-3 py-2.5 shadow-sm"
            >
              <a
                href={`/api/uploads/${d.filePath}`}
                target="_blank"
                rel="noreferrer"
                className="min-w-0"
              >
                <p className="text-sm font-medium text-gray-900 truncate">{d.title}</p>
                <p className="text-xs text-gray-500">{fmtDate(d.uploadedAt)}</p>
              </a>
              <button
                type="button"
                onClick={() => remove(d)}
                className="text-sm font-medium text-red-600 ml-3 shrink-0"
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
            className="text-sm font-medium text-gray-600"
          >
            {showRemoved ? "−" : "+"} Recently removed ({removed.length})
          </button>
          {showRemoved && (
            <div className="space-y-2 mt-2">
              {removed.map((r) => (
                <div
                  key={r.tombstoneId}
                  className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-lg px-3 py-2"
                >
                  <span className="text-sm text-gray-700">{r.label}</span>
                  <button
                    type="button"
                    onClick={() => bringBack(r.tombstoneId)}
                    className="text-sm font-medium text-primary ml-3"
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
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto flex items-center justify-between rounded-lg bg-gray-900 text-white px-4 py-3 shadow-lg">
          <span className="text-sm">{toast.label}</span>
          <button
            type="button"
            onClick={() => bringBack(toast.tombstoneId)}
            className="text-sm font-semibold text-white underline ml-3"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
