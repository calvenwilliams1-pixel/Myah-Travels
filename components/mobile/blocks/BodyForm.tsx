"use client";

// Body ("Text section") sheet form (multi-body plan, 2026-12-01).
// One TipTap instance for a later body block, with the first
// body's exact toolbar. Editor isolation: content is set once at
// mount (plus draft-restore syncs); the parent never drives the
// editor through props. Dirty guard: the live doc is compared
// canonically against the opened doc — open + close with no edits
// emits the ORIGINAL stored data byte-for-byte, so nothing is
// ever rewritten through TipTap normalization untouched.

import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { buildExtensions } from "@/lib/editor/extensions";
import {
  deserializeBodyContent,
  serializeBodyContent,
} from "@/lib/editor/body-content";
import { canonicalDocJson, type TipTapDoc } from "@/lib/posts/mobile-content";
import { downscaleImageFile } from "@/lib/client/downscale-image";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { photoUrl, photoVariantPath } from "@/lib/itinerary-photos-shared";
import PhotoLibraryPicker from "@/components/shared/PhotoLibraryPicker";
import EditorToolbar from "@/components/mobile/EditorToolbar";
import { Sheet } from "@/components/ui/Sheet";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";

function docFromData(data: Record<string, unknown>): TipTapDoc {
  const raw = typeof data.tiptapJson === "string" ? data.tiptapJson : "";
  const parsed = deserializeBodyContent(raw);
  if (
    parsed &&
    typeof parsed === "object" &&
    (parsed as TipTapDoc).type === "doc"
  ) {
    return parsed as TipTapDoc;
  }
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/**
 * The data to commit for a live editor doc: the ORIGINAL stored
 * data when the doc is canonically unchanged (no-edit open/close
 * sends nothing), else the latest data with a fresh serialized
 * tiptapJson (unknown keys preserved by the spread).
 */
export function bodyDataForDoc(
  doc: TipTapDoc,
  initialCanonical: string,
  originalData: Record<string, unknown>,
  latestData: Record<string, unknown>
): Record<string, unknown> {
  if (canonicalDocJson(doc) === initialCanonical) return originalData;
  return {
    ...latestData,
    tiptapJson: serializeBodyContent(JSON.stringify(doc)),
  };
}

export default function BodyForm({
  data,
  onChange,
  onBusyChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [imageSheetOpen, setImageSheetOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mount-time snapshots: the opened doc's canonical form (dirty
  // baseline) and the stored data object (emitted verbatim when
  // unchanged).
  const initialDocRef = useRef<TipTapDoc | null>(null);
  if (initialDocRef.current === null) {
    initialDocRef.current = docFromData(data);
  }
  const initialCanonicalRef = useRef(canonicalDocJson(initialDocRef.current));
  const originalDataRef = useRef(data);
  const dataRef = useRef(data);
  dataRef.current = data;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastEmittedCanonicalRef = useRef<string | null>(null);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: buildExtensions({
      forEditor: true,
      placeholder: "Start writing…",
    }),
    content: initialDocRef.current as any,
    autofocus: "end",
    editorProps: {
      attributes: {
        class:
          "prose prose-sm max-w-none min-h-[300px] px-3 py-3 focus:outline-none",
      },
    },
    onUpdate: ({ editor: ed }) => {
      const doc = ed.getJSON() as TipTapDoc;
      lastEmittedCanonicalRef.current = canonicalDocJson(doc);
      onChangeRef.current(
        bodyDataForDoc(
          doc,
          initialCanonicalRef.current,
          originalDataRef.current,
          dataRef.current
        )
      );
    },
  });

  // External data sync (draft restore / keep-phone-version): when
  // the parent swaps in a different doc than the editor holds —
  // and it isn't our own emission coming back — load it.
  useEffect(() => {
    if (!editor) return;
    const incoming = docFromData(data);
    const incomingCanonical = canonicalDocJson(incoming);
    if (incomingCanonical === lastEmittedCanonicalRef.current) return;
    if (incomingCanonical !== canonicalDocJson(editor.getJSON())) {
      editor.commands.setContent(incoming as any);
    }
  }, [data, editor]);

  function applyLink() {
    if (!editor) return;
    const raw = linkUrl.trim();
    if (!raw) return;
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const { from, to } = editor.state.selection;
    if (from === to) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: href,
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLinkOpen(false);
    setLinkUrl("");
  }

  function insertImage(path: string, alt: string | null) {
    if (!editor) return;
    const src = photoUrl(photoVariantPath(path));
    editor.chain().focus().setImage({ src, alt: alt ?? "" }).run();
    setImageSheetOpen(false);
    setPickerOpen(false);
  }

  async function uploadAndInsert(file: File) {
    setUploading(true);
    onBusyChange?.(true);
    setUploadError(null);
    try {
      const prepared = await downscaleImageFile(file);
      const form = new FormData();
      form.append("file", prepared);
      form.append("kind", "segment:other");
      const res = await fetchWithUploadRetry("/api/m/itinerary-photos", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.path) {
        setUploadError(payload?.error?.message ?? "That photo could not be saved.");
        return;
      }
      insertImage(payload.path as string, null);
    } catch {
      setUploadError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setUploading(false);
      onBusyChange?.(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-4 px-4 bg-surface border-b border-ui-border mb-3">
        <EditorToolbar
          editor={editor}
          onLink={() => setLinkOpen(true)}
          onImage={() => setImageSheetOpen(true)}
        />
      </div>
      <div className="border border-ui-border rounded-ui overflow-hidden bg-surface">
        {editor ? (
          <EditorContent editor={editor} />
        ) : (
          <div className="h-[300px] bg-canvas animate-pulse" />
        )}
      </div>
      {uploadError && (
        <p className="text-ui-secondary text-ui-danger mt-3">{uploadError}</p>
      )}

      {linkOpen && (
        <Sheet
          title="Add a link"
          ariaLabel="Add link"
          zClass="z-[80]"
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                onClick={applyLink}
                disabled={!linkUrl.trim()}
                className={`${CTA_PRIMARY} flex-1`}
              >
                Add link
              </button>
              <button
                type="button"
                onClick={() => setLinkOpen(false)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Cancel
              </button>
            </div>
          }
        >
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyLink();
            }}
            placeholder="example.com/page"
            autoFocus
            aria-label="Link address"
            className={INPUT_CLASSES}
          />
        </Sheet>
      )}

      {imageSheetOpen && (
        <Sheet title="Add a photo" ariaLabel="Add photo" zClass="z-[80]">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadAndInsert(f);
            }}
          />
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className={CTA_PRIMARY}
            >
              {uploading ? "Uploading…" : "Upload a photo"}
            </button>
            <button
              type="button"
              onClick={() => {
                setImageSheetOpen(false);
                setPickerOpen(true);
              }}
              className={CTA_SECONDARY}
            >
              Choose saved photo
            </button>
            <button
              type="button"
              onClick={() => setImageSheetOpen(false)}
              className={CTA_SECONDARY}
            >
              Cancel
            </button>
          </div>
        </Sheet>
      )}

      <PhotoLibraryPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={insertImage}
        listUrl="/api/m/media"
        variant="mobile"
        zClass="z-[80]"
      />
    </div>
  );
}
