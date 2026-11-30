// Preview snapshot hero guard (2026-11-30): a cover photo still
// uploading must never reach the preview snapshot. Only a stored
// path (set after a successful upload) may become the hero.

import { describe, it, expect } from "vitest";
import {
  buildPhonePreviewBlocks,
  createMobilePostContent,
  parseMobilePostContent,
} from "@/lib/posts/mobile-content";

function baseBlocks() {
  const parsed = parseMobilePostContent(createMobilePostContent("Title"));
  if (parsed.kind !== "blocks") throw new Error("expected blocks parse");
  return parsed.blocks;
}

function heroImageUrl(blocks: ReturnType<typeof baseBlocks>): string | null {
  const hero = blocks.find((b) => b.type === "hero");
  return (hero?.data.imageUrl as string | undefined) ?? null;
}

describe("buildPhonePreviewBlocks hero guard", () => {
  it("drops a blob: featured image (upload still in flight)", () => {
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: baseBlocks(),
      bodyBlockId: null,
      bodyDoc: null,
      title: "Title",
      featuredImageUrl: "blob:https://example.com/1234-5678",
    });
    expect(heroImageUrl(blocks)).toBeNull();
  });

  it("drops a data: featured image", () => {
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: baseBlocks(),
      bodyBlockId: null,
      bodyDoc: null,
      title: "Title",
      featuredImageUrl: "data:image/jpeg;base64,/9j/abc",
    });
    expect(heroImageUrl(blocks)).toBeNull();
  });

  it("keeps a stored featured image path", () => {
    const blocks = buildPhonePreviewBlocks({
      baseBlocks: baseBlocks(),
      bodyBlockId: null,
      bodyDoc: null,
      title: "Title",
      featuredImageUrl: "/api/uploads/itinerary-photos/abc.webp",
    });
    expect(heroImageUrl(blocks)).toBe("/api/uploads/itinerary-photos/abc.webp");
  });
});
