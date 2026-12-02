"use client";

import React, { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

/**
 * Private documents (desktop, parity pass 2026-12-01): the phone
 * section's twin, same words. Confirmations and vouchers only the
 * travellers on this trip can open — never on the wall. Uploads go
 * through the shared composite (ID-document guard included).
 */

const ID_FILENAME_RE = /(passport|licen[cs]e|driver|health.?card|\bsin\b|\bid\b)/i;

interface DocumentCardData {
  id: number;
  title: string;
  fileName: string | null;
  fileType: string | null;
  filePath: string;
  uploadedAt: string | null;
}

interface RemovedDoc {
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

export default function PortalDocumentsSection({ portalId }: { portalId: number }) {
  const [documents, setDocuments] = useState<DocumentCardData[]>([]);
  const [removed, setRemoved] = useState<RemovedDoc[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [idWarning, setIdWarning] = useState<File | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [toast, setToast] = useState<{ tombstoneId: number; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function refetch() {
    try {
      const res = await fetch(`/api/portal/${portalId}/documents`);
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setDocuments(data?.documents ?? []);
        setRemoved(data?.removed ?? []);
      }
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalId]);

  async function upload(file: File, acknowledgeNotId = false) {
    setUploading(true);
    setError(null);
    setNotice(null);
    setIdWarning(null);
    try {
      const form = new FormData();
      form.set("file", file);
      if (acknowledgeNotId) form.set("acknowledgeNotId", "true");
      const res = await fetch(`/api/portal/${portalId}/documents`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 201) {
        setNotice("Document added.");
        void refetch();
      } else if (data?.code === "policy_blocked") {
        setIdWarning(file);
      } else {
        setError(data?.error ?? "Couldn't upload that. Try again.");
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
      const res = await fetch(`/api/portal/${portalId}/documents/${doc.id}`, {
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
        void refetch();
      } else {
        setError(data?.error ?? "Couldn't remove it. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  async function bringBack(tombstoneId: number) {
    setToast(null);
    try {
      const res = await fetch(`/api/portal/undo/${tombstoneId}`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) void refetch();
      else setError("That can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold">
          Private documents — travellers can&apos;t see these ({documents.length})
        </h3>
        <Button
          variant="secondary"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? "Uploading…" : "+ Add"}
        </Button>
      </div>
      <p className="text-sm text-gray-600 mb-3">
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
          else void upload(f);
        }}
      />

      {idWarning && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 mb-3">
          <p className="text-sm text-amber-800 mb-2">
            &quot;{idWarning.name}&quot; looks like an ID document. Those don&apos;t belong
            here. If it isn&apos;t one, you can upload it anyway.
          </p>
          <div className="flex gap-2">
            <Button disabled={uploading} onClick={() => void upload(idWarning, true)}>
              Upload anyway
            </Button>
            <Button variant="secondary" onClick={() => setIdWarning(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {notice && <p className="text-sm text-green-700 mb-2">{notice}</p>}
      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

      {isLoading ? (
        <p className="text-gray-500">Loading...</p>
      ) : documents.length === 0 ? (
        <EmptyState
          size="sm"
          icon={FileText}
          tone="stone"
          title="No documents yet"
          body="Add confirmations and vouchers here."
        />
      ) : (
        <div className="space-y-2">
          {documents.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between border border-gray-200 rounded-lg px-3 py-2"
            >
              <a
                href={`/api/uploads/${d.filePath}`}
                target="_blank"
                rel="noreferrer"
                className="min-w-0"
              >
                <span className="block font-medium truncate">{d.title}</span>
                <span className="block text-xs text-gray-500">{fmtDate(d.uploadedAt)}</span>
              </a>
              <button
                type="button"
                onClick={() => void remove(d)}
                className="text-red-500 hover:text-red-700 text-sm ml-3 shrink-0"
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
                  <span className="text-sm">{r.label}</span>
                  <button
                    type="button"
                    onClick={() => void bringBack(r.tombstoneId)}
                    className="text-sm font-medium text-primary ml-3 shrink-0"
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
        <div className="fixed bottom-6 right-6 z-50">
          <div className="rounded-lg bg-gray-800 text-white px-4 py-3 flex items-center gap-3 shadow-lg">
            <span className="text-sm">{toast.label}</span>
            <button
              type="button"
              onClick={() => void bringBack(toast.tombstoneId)}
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
