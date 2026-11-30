"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import MoveFileModal from "./MoveFileModal";
import {
  PHOTO_CATEGORIES,
  PHOTO_FOLDER,
  normalizePhotoCategory,
} from "@/lib/itinerary-photos-shared";

interface MediaRowActionsProps {
  mediaId: number;
  fileName: string;
  currentFolderId: number | null;
  folder?: string | null;
  deleteAction: (formData: FormData) => void | Promise<void>;
}

export default function MediaRowActions({
  mediaId,
  fileName,
  currentFolderId,
  folder,
  deleteAction,
}: MediaRowActionsProps) {
  const router = useRouter();
  const [moving, setMoving] = useState(false);
  const [hiding, setHiding] = useState(false);
  const isItineraryPhoto = folder === PHOTO_FOLDER;

  async function hideFromLibrary() {
    setHiding(true);
    try {
      const res = await fetch(`/api/media/${mediaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hidden: true }),
      });
      if (res.ok) router.refresh();
    } finally {
      setHiding(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setMoving(true)}
        className="text-xs px-2 py-1 rounded bg-gray-100 hover:bg-gray-200"
      >
        Move
      </button>
      {isItineraryPhoto ? (
        <button
          type="button"
          disabled={hiding}
          onClick={() => void hideFromLibrary()}
          title="Hide from the saved-photo picker. Trips using this photo keep showing it."
          className="text-xs px-2 py-1 rounded bg-amber-100 text-amber-800 hover:bg-amber-200 disabled:opacity-50"
        >
          {hiding ? "Hiding…" : "Hide from library"}
        </button>
      ) : (
        <form action={deleteAction}>
          <input type="hidden" name="id" value={mediaId} />
          <button
            type="submit"
            className="text-xs px-2 py-1 rounded bg-red-100 text-red-700 hover:bg-red-200"
          >
            Delete
          </button>
        </form>
      )}
      {moving && (
        <MoveFileModal
          mediaId={mediaId}
          fileName={fileName}
          currentFolderId={currentFolderId}
          onClose={() => setMoving(false)}
        />
      )}
    </div>
  );
}

/**
 * Category picker for itinerary photos in the media table. Changing
 * it PATCHes the row's library category (desktop management only —
 * the phone has no management UI).
 */
export function CategorySelect({
  mediaId,
  category,
}: {
  mediaId: number;
  category: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(normalizePhotoCategory(category));
  const [saving, setSaving] = useState(false);

  async function change(next: string) {
    setValue(next as typeof value);
    setSaving(true);
    try {
      const res = await fetch(`/api/media/${mediaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: next }),
      });
      if (res.ok) router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <select
      value={value}
      disabled={saving}
      onChange={(e) => void change(e.target.value)}
      className="text-xs rounded border border-gray-300 px-1.5 py-1 bg-white disabled:opacity-50"
      aria-label="Photo category"
    >
      {PHOTO_CATEGORIES.map((c) => (
        <option key={c.slug} value={c.slug}>
          {c.label}
        </option>
      ))}
    </select>
  );
}
