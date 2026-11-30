// Block patch schemas (blocks-editable plan, 2026-11-30): caps,
// ratchet, URL provenance, unknown-key preservation,
// normalization, baseHash checks, restore validation.

import { describe, it, expect } from "vitest";
import {
  mergeBlockPatchData,
  prepareBlockPatches,
  validateRestoredBlock,
  isStoredAssetUrl,
} from "@/lib/blocks/schemas";
import { hashBlockData } from "@/lib/blocks/block-hash";
import { BLOCK_LIMITS } from "@/lib/blocks/limits";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData } from "@/types/blocks";

const GOOD_URL = "/api/uploads/itinerary-photos/abc123.webp";

describe("URL provenance", () => {
  it("accepts stored asset paths", () => {
    expect(isStoredAssetUrl(GOOD_URL)).toBe(true);
    expect(isStoredAssetUrl("/api/uploads/posts/x-y_z.jpg")).toBe(true);
  });

  it("rejects external, blob, data, javascript, and traversal", () => {
    expect(isStoredAssetUrl("https://evil.com/x.png")).toBe(false);
    expect(isStoredAssetUrl("http://evil.com/x.png")).toBe(false);
    expect(isStoredAssetUrl("//evil.com/x.png")).toBe(false);
    expect(isStoredAssetUrl("blob:http://localhost/abc")).toBe(false);
    expect(isStoredAssetUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isStoredAssetUrl("javascript:alert(1)")).toBe(false);
    expect(isStoredAssetUrl("/api/uploads/../etc/passwd")).toBe(false);
    expect(isStoredAssetUrl("/uploads/x.png")).toBe(false);
  });

  it("image patch rejects a NEW external URL but grandfathers the stored one", () => {
    const stored = { imageUrl: "https://cdn.example.com/old.jpg", alt: "" };
    const keep = mergeBlockPatchData(
      "image",
      { imageUrl: "https://cdn.example.com/old.jpg", caption: "hi" },
      stored
    );
    expect(keep.ok).toBe(true);
    const swap = mergeBlockPatchData(
      "image",
      { imageUrl: "https://cdn.example.com/new.jpg" },
      stored
    );
    expect(swap.ok).toBe(false);
    const good = mergeBlockPatchData("image", { imageUrl: GOOD_URL }, stored);
    expect(good.ok).toBe(true);
    const cleared = mergeBlockPatchData("image", { imageUrl: "" }, stored);
    expect(cleared.ok).toBe(true);
  });

  it("gallery rejects new external URLs, keeps stored ones", () => {
    const stored = {
      images: [{ url: "https://cdn.example.com/a.jpg", caption: "A" }],
    };
    const keep = mergeBlockPatchData(
      "gallery",
      {
        images: [
          { url: "https://cdn.example.com/a.jpg", caption: "A" },
          { url: GOOD_URL, caption: "" },
        ],
      },
      stored
    );
    expect(keep.ok).toBe(true);
    const bad = mergeBlockPatchData(
      "gallery",
      { images: [{ url: "https://evil.com/x.jpg", caption: "" }] },
      stored
    );
    expect(bad.ok).toBe(false);
  });
});

describe("normalization + merge", () => {
  it("trims, strips control chars, NFC-normalizes", () => {
    const r = mergeBlockPatchData(
      "quote",
      { text: "  hello\u0000 world  ", author: "  Ann  " },
      { text: "", author: "" }
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.text).toBe("hello world");
      expect(r.data.author).toBe("Ann");
    }
  });

  it("preserves unknown stored keys, ignores unknown patch keys", () => {
    const stored = {
      text: "old",
      author: "A",
      desktopOnly: { layout: "fancy" },
    };
    const r = mergeBlockPatchData(
      "quote",
      { text: "new", author: "B", injected: "nope" },
      stored
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.desktopOnly).toEqual({ layout: "fancy" });
      expect(r.data.injected).toBeUndefined();
      expect(r.data.text).toBe("new");
    }
  });

  it("gallery items keep unknown per-item keys", () => {
    const stored = { images: [{ url: GOOD_URL, caption: "c", credit: "Me" }] };
    const r = mergeBlockPatchData(
      "gallery",
      { images: [{ url: GOOD_URL, caption: "c2", credit: "Me" }] },
      stored
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      const imgs = r.data.images as { credit?: string; caption?: string }[];
      expect(imgs[0].credit).toBe("Me");
      expect(imgs[0].caption).toBe("c2");
    }
  });

  it("drops all-blank rows (facts, pros/cons, gallery slots)", () => {
    const facts = mergeBlockPatchData(
      "quickFacts",
      {
        facts: [
          { label: "When", value: "May" },
          { label: "", value: "" },
          { label: "  ", value: "" },
        ],
      },
      { facts: [] }
    );
    expect(facts.ok).toBe(true);
    if (facts.ok) expect(facts.data.facts).toHaveLength(1);

    const pc = mergeBlockPatchData(
      "prosCons",
      { pros: ["Great", "", "  "], cons: [] },
      { pros: [], cons: [] }
    );
    expect(pc.ok).toBe(true);
    if (pc.ok) expect(pc.data.pros).toEqual(["Great"]);
  });
});

describe("caps + ratchet", () => {
  it("rejects oversized CHANGED fields", () => {
    const long = "x".repeat(BLOCK_LIMITS.quote.text + 1);
    const r = mergeBlockPatchData("quote", { text: long, author: "" }, { text: "", author: "" });
    expect(r.ok).toBe(false);
  });

  it("allows oversized UNCHANGED fields (ratchet)", () => {
    const long = "x".repeat(BLOCK_LIMITS.quote.text + 500);
    const stored = { text: long, author: "A" };
    // Patch changes only the author; text rides along unchanged.
    const r = mergeBlockPatchData("quote", { text: long, author: "B" }, stored);
    expect(r.ok).toBe(true);
    // Whitespace-only difference still counts as unchanged.
    const r2 = mergeBlockPatchData(
      "quote",
      { text: `  ${long}  `, author: "B" },
      stored
    );
    expect(r2.ok).toBe(true);
  });

  it("row caps: server hard cap rejects, UI cap is client-only", () => {
    const many = Array.from(
      { length: BLOCK_LIMITS.quickFacts.serverRows + 1 },
      (_, i) => ({ label: `L${i}`, value: "v" })
    );
    const r = mergeBlockPatchData("quickFacts", { facts: many }, { facts: [] });
    expect(r.ok).toBe(false);
    // Between UI cap and server cap: allowed (desktop may have more).
    const mid = Array.from(
      { length: BLOCK_LIMITS.quickFacts.uiRows + 5 },
      (_, i) => ({ label: `L${i}`, value: "v" })
    );
    const r2 = mergeBlockPatchData("quickFacts", { facts: mid }, { facts: [] });
    expect(r2.ok).toBe(true);
  });

  it("verdict rating: integer 0–5 only; 0 clears the key", () => {
    expect(
      mergeBlockPatchData("verdict", { text: "", rating: 3.5 }, { text: "" }).ok
    ).toBe(false);
    expect(
      mergeBlockPatchData("verdict", { text: "", rating: 6 }, { text: "" }).ok
    ).toBe(false);
    expect(
      mergeBlockPatchData("verdict", { text: "", rating: -1 }, { text: "" }).ok
    ).toBe(false);
    const cleared = mergeBlockPatchData(
      "verdict",
      { text: "ok", rating: 0 },
      { text: "", rating: 4 }
    );
    expect(cleared.ok).toBe(true);
    if (cleared.ok) expect("rating" in cleared.data).toBe(false);
    const set = mergeBlockPatchData(
      "verdict",
      { text: "ok", rating: 5 },
      { text: "" }
    );
    expect(set.ok).toBe(true);
    if (set.ok) expect(set.data.rating).toBe(5);
  });

  it("callout variant must be in the desktop enum", () => {
    expect(
      mergeBlockPatchData("callout", { variant: "danger", text: "x" }, { variant: "tip", text: "" }).ok
    ).toBe(false);
    for (const v of ["tip", "warning", "info"]) {
      expect(
        mergeBlockPatchData("callout", { variant: v, text: "x" }, { variant: "tip", text: "" }).ok
      ).toBe(true);
    }
  });

  it("per-block serialized size cap (ratcheted: growth past cap rejected)", () => {
    const pad = "y".repeat(20 * 1024);
    const stored = { facts: [{ label: "a", value: "b" }], pad };
    const bigFacts = Array.from({ length: 60 }, (_, i) => ({
      label: `L${i}`,
      value: "v".repeat(300),
    }));
    const r = mergeBlockPatchData("quickFacts", { facts: bigFacts }, stored);
    expect(r.ok).toBe(false);
    // Already-oversized stored block stays editable when the patch
    // doesn't grow it.
    const huge = "y".repeat(BLOCK_LIMITS.blockBytes + 100);
    const r2 = mergeBlockPatchData(
      "quickFacts",
      { facts: [{ label: "a", value: "b" }] },
      { facts: [{ label: "a", value: "b" }], pad: huge }
    );
    expect(r2.ok).toBe(true);
  });
});

describe("prepareBlockPatches", () => {
  function blocks(): BlockData[] {
    return [
      { id: "t1", type: "title", data: { text: "T", level: 1 } },
      {
        id: "b1",
        type: "body",
        data: {
          tiptapJson: serializeBodyContent(
            JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
          ),
        },
      },
      { id: "qf1", type: "quickFacts", data: { facts: [{ label: "When", value: "May" }] } },
      { id: "u1", type: "futureThing", data: { x: 1 } } as unknown as BlockData,
    ];
  }

  it("prepares a valid patch and returns the new hash", () => {
    const bs = blocks();
    const r = prepareBlockPatches(bs, 1, [
      {
        id: "qf1",
        baseHash: hashBlockData(bs[2].data),
        data: { facts: [{ label: "When", value: "June" }] },
      },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.patches[0].hash).toBe(hashBlockData(r.patches[0].data));
    }
  });

  it("stale baseHash → 409 stale_block_edit; force skips it", () => {
    const bs = blocks();
    const r = prepareBlockPatches(bs, 1, [
      { id: "qf1", baseHash: "deadbeef", data: { facts: [] } },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(409);
      expect(r.code).toBe("stale_block_edit");
      expect(r.blockId).toBe("qf1");
    }
    const forced = prepareBlockPatches(
      bs,
      1,
      [{ id: "qf1", baseHash: "deadbeef", data: { facts: [] } }],
      { force: true }
    );
    expect(forced.ok).toBe(true);
  });

  it("rejects first body, unknown types, missing blocks, duplicates", () => {
    const bs = blocks();
    const firstBody = prepareBlockPatches(bs, 1, [
      { id: "b1", baseHash: "x", data: {} },
    ]);
    expect(firstBody.ok).toBe(false);
    if (!firstBody.ok) expect(firstBody.code).toBe("first_body_uses_body_doc");

    const unknown = prepareBlockPatches(bs, 1, [
      { id: "u1", baseHash: "x", data: {} },
    ]);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe("block_not_editable");

    const missing = prepareBlockPatches(bs, 1, [
      { id: "nope", baseHash: "x", data: {} },
    ]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe("block_not_found");

    const dup = prepareBlockPatches(bs, 1, [
      { id: "qf1", baseHash: hashBlockData(bs[2].data), data: { facts: [] } },
      { id: "qf1", baseHash: hashBlockData(bs[2].data), data: { facts: [] } },
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe("overlapping_block_ops");
  });
});

describe("validateRestoredBlock", () => {
  it("accepts valid known blocks", () => {
    expect(
      validateRestoredBlock({
        id: "q1",
        type: "quote",
        data: { text: "hi", author: "A" },
      })
    ).toBeNull();
    expect(
      validateRestoredBlock({
        id: "b2",
        type: "body",
        data: { tiptapJson: "{}" },
      })
    ).toBeNull();
  });

  it("rejects invalid data through the same schemas", () => {
    expect(
      validateRestoredBlock({
        id: "v1",
        type: "verdict",
        data: { text: "x", rating: 99 },
      })
    ).not.toBeNull();
    expect(
      validateRestoredBlock({
        id: "i1",
        type: "image",
        data: { imageUrl: "https://evil.com/x.jpg", alt: "" },
      })
    ).not.toBeNull();
    expect(
      validateRestoredBlock({
        id: "c1",
        type: "callout",
        data: { variant: "danger", text: "x" },
      })
    ).not.toBeNull();
  });

  it("unknown types pass with size cap only", () => {
    expect(
      validateRestoredBlock({ id: "u1", type: "futureThing", data: { x: 1 } })
    ).toBeNull();
    expect(
      validateRestoredBlock({
        id: "u1",
        type: "futureThing",
        data: { pad: "z".repeat(BLOCK_LIMITS.blockBytes) },
      })
    ).not.toBeNull();
  });
});
