"use client";

import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import TipTapEditor from "@/components/editor/TipTapEditor";

interface PortalSpecificItemModalProps {
  portalId: number;
  onClose: () => void;
  onSaved: () => void;
}

const CATEGORIES = ["guide", "checklist", "faq", "alert", "document", "other"];
const OFFICE_EXTS = ["doc", "docx", "xls", "xlsx"];
const ID_FILENAME_RE = /(passport|licen[cs]e|driver|health.?card|\bsin\b|\bid\b)/i;

/** "IMG_2041-beach_day.pdf" → "IMG 2041 beach day" (mirrors the server). */
function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || "Wall item";
}

function fileExt(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

/**
 * Add-to-wall modal (parity pass, 2026-12-01): same ID guard, title
 * prefill, display choice, and TXT support as the phone's wall
 * upload. PDFs/photos/text go through the shared upload composite;
 * Word/Excel keep the desktop legacy path (download cards — the
 * phone refuses them on the wall, the computer still allows them).
 */
export default function PortalSpecificItemModal({ portalId, onClose, onSaved }: PortalSpecificItemModalProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState("text");
  const [category, setCategory] = useState("alert");
  const [textContent, setTextContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [displayMode, setDisplayMode] = useState<"card" | "full">("card");
  const [idWarning, setIdWarning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());

  const ext = file ? fileExt(file.name) : "";
  const isOffice = OFFICE_EXTS.includes(ext);
  const isPdf = ext === "pdf" || isOffice;
  // PDFs (and office download cards) always show as a card.
  const fullDisabled = type !== "text" && isPdf;
  const effectiveDisplayMode = fullDisabled ? "card" : displayMode;

  function pickFile(f: File | null) {
    setFile(f);
    setIdWarning(false);
    if (f && !title.trim()) setTitle(titleFromFileName(f.name));
  }

  async function handleSave(acknowledgeNotId = false) {
    if (!title.trim()) {
      setError("Title is required");
      return;
    }
    if (type !== "text" && !file) {
      setError("Pick a file first.");
      return;
    }
    // ID guard (same words as the phone): warn before anything uploads.
    if (file && !acknowledgeNotId && ID_FILENAME_RE.test(file.name)) {
      setIdWarning(true);
      return;
    }

    setIsSaving(true);
    setError(null);
    setIdWarning(false);

    try {
      if (type === "text") {
        const res = await fetch(`/api/portal/${portalId}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            description: description || undefined,
            type,
            category,
            textContent,
            displayMode: effectiveDisplayMode,
          }),
        });
        const data = await res.json().catch(() => null);
        if (data?.success) onSaved();
        else setError(typeof data?.error === "string" ? data.error : "Save failed");
        return;
      }

      if (!file) return;

      if (isOffice) {
        // Legacy desktop path: office files are download-only cards.
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folder", "portal");
        const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
        const uploadData = await uploadRes.json().catch(() => null);
        if (!uploadData?.success) {
          setError("Upload failed");
          return;
        }
        const res = await fetch(`/api/portal/${portalId}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            description: description || undefined,
            type: "pdf",
            category,
            filePath: uploadData.filePath,
            displayMode: "card",
          }),
        });
        const data = await res.json().catch(() => null);
        if (data?.success) onSaved();
        else setError(typeof data?.error === "string" ? data.error : "Save failed");
        return;
      }

      const form = new FormData();
      form.set("file", file);
      form.set("title", title);
      if (description) form.set("description", description);
      form.set("category", category);
      form.set("displayMode", effectiveDisplayMode);
      if (acknowledgeNotId) form.set("acknowledgeNotId", "true");
      const res = await fetch(`/api/portal/${portalId}/items/upload`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey.current },
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onSaved();
      } else if (data?.code === "policy_blocked") {
        setIdWarning(true);
      } else {
        setError(data?.error ?? "Save failed");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg p-6 max-w-md w-full max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-semibold mb-4">Add Portal-Specific Content</h3>

        <div className="space-y-4">
          <Input
            label="Title *"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Flight Change Notice"
          />

          <Input
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional description"
          />

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
            <div className="flex gap-3">
              {["text", "pdf", "image"].map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium ${
                    type === t ? "bg-primary text-white" : "bg-gray-100 text-gray-600"
                  }`}
                >
                  {t === "pdf" ? "FILE" : t.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat.charAt(0).toUpperCase() + cat.slice(1)}
                </option>
              ))}
            </select>
          </div>

          {type === "text" ? (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Content</label>
              <div className="border border-gray-300 rounded-lg overflow-hidden [&_.ProseMirror]:min-h-[160px]">
                <TipTapEditor
                  initialContent=""
                  onChange={(html) => setTextContent(html)}
                  placeholder="Write the note or document..."
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Upload {type === "pdf" ? "file (PDF, Word, Excel, or text)" : type.toUpperCase()}
              </label>
              <input
                type="file"
                accept={type === "pdf" ? ".pdf,.doc,.docx,.xls,.xlsx,.txt" : "image/*"}
                onChange={(e) => pickFile(e.target.files?.[0] || null)}
                className="w-full"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">How it appears</label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setDisplayMode("card")}
                aria-pressed={effectiveDisplayMode === "card"}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${
                  effectiveDisplayMode === "card" ? "bg-primary text-white" : "bg-gray-100 text-gray-600"
                }`}
              >
                Card
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode("full")}
                disabled={fullDisabled}
                aria-pressed={effectiveDisplayMode === "full"}
                className={`px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40 ${
                  effectiveDisplayMode === "full" ? "bg-primary text-white" : "bg-gray-100 text-gray-600"
                }`}
              >
                Full
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {fullDisabled
                ? "PDFs open in the document viewer."
                : effectiveDisplayMode === "card"
                  ? "Card — travellers tap to open."
                  : "Full — visible on the wall."}
            </p>
          </div>

          {idWarning && file && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
              <p className="text-sm text-amber-800 mb-2">
                This looks like an ID document. Everyone on this trip will see it on the wall.
              </p>
              <div className="flex gap-2">
                <Button disabled={isSaving} onClick={() => void handleSave(true)}>
                  Add it anyway
                </Button>
                <Button variant="secondary" onClick={() => setIdWarning(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {error && <p className="text-red-600 text-sm">{error}</p>}

          <div className="flex gap-3 justify-end">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={() => void handleSave()} disabled={isSaving}>
              {isSaving ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
