"use client";

// Image sheet form: PhotoField (library + upload, retry helper
// inside) + caption. Stored block URLs are public paths
// (/api/uploads/…); PhotoField speaks relative paths, so convert
// both ways. A photo added on the computer via external URL can't
// be represented by PhotoField — show it as-is and let her
// replace it; untouched, it stays grandfathered. Alt text is
// preserved untouched (desktop edits it).

import React from "react";
import PhotoField from "@/components/shared/PhotoField";
import { photoUrl } from "@/lib/itinerary-photos-shared";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";

const UPLOADS_PREFIX = "/api/uploads/";

function relativePath(imageUrl: string): string | null {
  return imageUrl.startsWith(UPLOADS_PREFIX)
    ? imageUrl.slice(UPLOADS_PREFIX.length)
    : null;
}

export default function ImageForm({
  data,
  onChange,
  onBusyChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const imageUrl = typeof data.imageUrl === "string" ? data.imageUrl : "";
  const caption = typeof data.caption === "string" ? data.caption : "";
  const rel = relativePath(imageUrl);
  const isExternal = imageUrl !== "" && rel === null;

  return (
    <div className="space-y-4">
      {isExternal && (
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt=""
            className="w-full max-h-64 object-cover rounded-ui border border-ui-border"
          />
          <p className="text-xs text-ui-subtle mt-1">
            This photo was added on the computer. Pick a new one below
            to replace it.
          </p>
        </div>
      )}
      <PhotoField
        value={rel}
        onChange={(path) =>
          onChange({ ...data, imageUrl: path ? photoUrl(path) : "" })
        }
        uploadUrl="/api/m/itinerary-photos"
        uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
        uploadKind="segment:other"
        libraryUrl="/api/m/media"
        pickerVariant="mobile"
        label="Photo"
        onBusyChange={onBusyChange}
      />
      <div>
        <label htmlFor="image-caption" className="font-sans text-sm font-medium text-ui-text block mb-1">
          Caption (optional)
        </label>
        <input
          id="image-caption"
          type="text"
          value={caption}
          onChange={(e) => onChange({ ...data, caption: e.target.value })}
          placeholder="Shown under the photo"
          maxLength={BLOCK_LIMITS.image.caption}
          className="w-full border border-ui-border-strong rounded-ui px-3 py-2.5 font-sans text-base text-ui-text bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
    </div>
  );
}
