// Server-side validation for phone block patches (blocks-editable
// plan, 2026-11-30).
//
// The phone sends whole-data replacements per block
// (blockPatches: [{id, baseHash, data}]). Before anything is
// applied, each patch is:
//   1. checked against the stored block (exists, editable type,
//      not the first body, baseHash matches — else 409
//      stale_block_edit, atomic reject);
//   2. normalized (trim, strip NUL/control chars, NFC, drop
//      all-blank rows);
//   3. validated per type with the ratchet rule: a cap violation
//      is rejected ONLY when that field changed in this patch, so
//      oversized pre-existing desktop data can never brick phone
//      saves;
//   4. merged onto the stored data ({...stored, ...validated}) so
//      desktop-only unknown keys survive a phone edit.
//
// Image URLs: a NEW value must be a stored asset path
// (/api/uploads/…). A value identical to what's already stored is
// grandfathered (desktop's URL mode can store external URLs).
// blob:/data:/javascript: are never accepted as new values.
//
// restoreBlocks run through the same validation (closing the back
// door shipped with block removal): known types get their schema
// with server hard caps; unknown types pass with a size cap only.

import { z } from "zod";
import type { BlockData } from "@/types/blocks";
import { hashBlockData } from "./block-hash";
import { getBlockDefinition, isBlockDataEmpty } from "./registry";
import {
  BLOCK_LIMITS,
  CALLOUT_VARIANTS,
  MAX_PHONE_BODY_BLOCKS,
  MAX_PHONE_POST_BLOCKS,
  PHONE_SINGLETON_BLOCK_TYPES,
  isEditablePhoneBlockType,
  type EditablePhoneBlockType,
} from "./limits";
import {
  deserializeBodyContent,
  serializeBodyContent,
} from "@/lib/editor/body-content";
import {
  bodyDocOf,
  isRoundTripStable,
  sanitizeDoc,
} from "@/lib/posts/mobile-content";

export interface BlockPatchInput {
  id: string;
  baseHash: string;
  data: Record<string, unknown>;
}

export interface PreparedBlockPatch {
  id: string;
  /** Merged, normalized data ready to store. */
  data: Record<string, unknown>;
  /** Hash of the merged data (returned to the client). */
  hash: string;
}

export type PrepareResult =
  | { ok: true; patches: PreparedBlockPatch[] }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      blockId?: string;
    };

const GENERIC = "Something went wrong. Please try again.";

// ---------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------

/** Strip NUL + control chars (keep \n and \t), NFC-normalize. */
function cleanText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function cleanField(value: unknown): string {
  return typeof value === "string" ? cleanText(value).trim() : "";
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// ---------------------------------------------------------------------
// URL provenance
// ---------------------------------------------------------------------

const STORED_ASSET_RE = /^\/api\/uploads\/[A-Za-z0-9._/-]+$/;

export function isStoredAssetUrl(url: string): boolean {
  if (!STORED_ASSET_RE.test(url)) return false;
  if (url.includes("..")) return false;
  return true;
}

/**
 * A URL is acceptable when it's empty (cleared), a stored asset
 * path, or byte-identical to the value already stored
 * (grandfathered desktop data).
 */
function urlAllowed(url: string, storedUrl: unknown): boolean {
  if (url === "") return true;
  if (isStoredAssetUrl(url)) return true;
  return typeof storedUrl === "string" && url === storedUrl;
}

// ---------------------------------------------------------------------
// Per-type validators. Each returns the normalized KNOWN fields to
// merge, or an error message. `stored` drives the ratchet: caps
// only bite on fields whose value actually changed.
// ---------------------------------------------------------------------

type ValidatorResult =
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; message: string };

function capError(label: string): ValidatorResult {
  return { ok: false, message: `${label} is too long. Shorten it and try again.` };
}

function validateQuickFacts(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const raw = patch.facts;
  if (!Array.isArray(raw)) {
    return { ok: false, message: "Those facts could not be saved." };
  }
  const cleanRows = (v: unknown): { label: string; value: string }[] => {
    if (!Array.isArray(v)) return [];
    const out: { label: string; value: string }[] = [];
    for (const row of v) {
      if (!row || typeof row !== "object") continue;
      const label = cleanField((row as { label?: unknown }).label);
      const value = cleanField((row as { value?: unknown }).value);
      if (!label && !value) continue; // drop all-blank rows
      out.push({ label, value });
    }
    return out;
  };
  const facts = cleanRows(raw);
  // Ratchet compares cleaned-vs-cleaned so whitespace-only
  // differences in desktop data don't count as "changed".
  if (!deepEqual(facts, cleanRows(stored.facts))) {
    if (facts.length > BLOCK_LIMITS.quickFacts.serverRows) {
      return { ok: false, message: "That's too many facts for one section." };
    }
    for (const f of facts) {
      if (f.label.length > BLOCK_LIMITS.quickFacts.label) return capError("A fact label");
      if (f.value.length > BLOCK_LIMITS.quickFacts.value) return capError("A fact value");
    }
  }
  return { ok: true, fields: { facts } };
}

function validateProsCons(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const cleanList = (v: unknown): string[] | null => {
    if (!Array.isArray(v)) return null;
    return v.map(cleanField).filter((s) => s.length > 0);
  };
  const pros = cleanList(patch.pros);
  const cons = cleanList(patch.cons);
  if (pros === null || cons === null) {
    return { ok: false, message: "Those pros and cons could not be saved." };
  }
  if (!deepEqual(pros, cleanList(stored.pros) ?? [])) {
    if (pros.length > BLOCK_LIMITS.prosCons.serverItems) {
      return { ok: false, message: "That's too many pros for one section." };
    }
    if (pros.some((p) => p.length > BLOCK_LIMITS.prosCons.item)) return capError("A pro");
  }
  if (!deepEqual(cons, cleanList(stored.cons) ?? [])) {
    if (cons.length > BLOCK_LIMITS.prosCons.serverItems) {
      return { ok: false, message: "That's too many cons for one section." };
    }
    if (cons.some((c) => c.length > BLOCK_LIMITS.prosCons.item)) return capError("A con");
  }
  return { ok: true, fields: { pros, cons } };
}

function validateVerdict(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const text = cleanField(patch.text);
  const fields: Record<string, unknown> = { text };
  if (text !== cleanField(stored.text) && text.length > BLOCK_LIMITS.verdict.text) {
    return capError("The verdict");
  }
  if (patch.rating !== undefined) {
    const rating = patch.rating;
    if (
      typeof rating !== "number" ||
      !Number.isInteger(rating) ||
      rating < BLOCK_LIMITS.verdict.ratingMin ||
      rating > BLOCK_LIMITS.verdict.ratingMax
    ) {
      return { ok: false, message: "That rating could not be saved." };
    }
    // 0 = cleared: store no rating key (matches desktop, which
    // only ever writes 1–5).
    fields.rating = rating === 0 ? undefined : rating;
  }
  return { ok: true, fields };
}

function validateCallout(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const variant = patch.variant ?? "tip";
  if (
    typeof variant !== "string" ||
    !(CALLOUT_VARIANTS as readonly string[]).includes(variant)
  ) {
    return { ok: false, message: "That tip style could not be saved." };
  }
  const text = cleanField(patch.text);
  if (text !== cleanField(stored.text) && text.length > BLOCK_LIMITS.callout.text) {
    return capError("The tip");
  }
  return { ok: true, fields: { variant, text } };
}

function validateQuote(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const text = cleanField(patch.text);
  const author = cleanField(patch.author);
  if (text !== cleanField(stored.text) && text.length > BLOCK_LIMITS.quote.text) {
    return capError("The quote");
  }
  if (author !== cleanField(stored.author) && author.length > BLOCK_LIMITS.quote.author) {
    return capError("The quote author");
  }
  return { ok: true, fields: { text, author } };
}

function validateImage(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const fields: Record<string, unknown> = {};
  if (patch.imageUrl !== undefined) {
    const url = typeof patch.imageUrl === "string" ? patch.imageUrl.trim() : "";
    if (url.length > BLOCK_LIMITS.image.url || !urlAllowed(url, stored.imageUrl)) {
      return { ok: false, message: "That photo could not be saved." };
    }
    fields.imageUrl = url;
  }
  if (patch.caption !== undefined) {
    const caption = cleanField(patch.caption);
    if (caption !== cleanField(stored.caption) && caption.length > BLOCK_LIMITS.image.caption) {
      return capError("The caption");
    }
    fields.caption = caption;
  }
  if (patch.alt !== undefined) {
    const alt = cleanField(patch.alt);
    if (alt !== cleanField(stored.alt) && alt.length > BLOCK_LIMITS.image.alt) {
      return capError("The photo description");
    }
    fields.alt = alt;
  }
  return { ok: true, fields };
}

function validateGallery(
  patch: Record<string, unknown>,
  stored: Record<string, unknown>
): ValidatorResult {
  const raw = patch.images;
  if (!Array.isArray(raw)) {
    return { ok: false, message: "Those photos could not be saved." };
  }
  const storedImages = Array.isArray(stored.images) ? stored.images : [];
  const storedUrls = new Set(
    storedImages
      .map((img) =>
        img && typeof img === "object"
          ? (img as { url?: unknown }).url
          : undefined
      )
      .filter((u): u is string => typeof u === "string")
  );
  const normalizeItems = (
    list: unknown[]
  ): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const url = typeof rec.url === "string" ? rec.url.trim() : "";
      if (!url) continue;
      const next: Record<string, unknown> = { ...rec, url };
      if (typeof rec.caption === "string") {
        next.caption = cleanField(rec.caption);
      }
      out.push(next);
    }
    return out;
  };
  const images = normalizeItems(raw);
  for (const img of images) {
    const url = img.url as string;
    if (url.length > BLOCK_LIMITS.gallery.url || (!isStoredAssetUrl(url) && !storedUrls.has(url))) {
      return { ok: false, message: "One of those photos could not be saved." };
    }
  }
  if (!deepEqual(images, normalizeItems(storedImages))) {
    if (images.length > BLOCK_LIMITS.gallery.serverPhotos) {
      return { ok: false, message: "That's too many photos for one gallery." };
    }
    for (const img of images) {
      const caption = img.caption;
      if (typeof caption === "string" && caption.length > BLOCK_LIMITS.gallery.caption) {
        return capError("A photo caption");
      }
    }
  }
  return { ok: true, fields: { images } };
}

/**
 * Body ("Text section") patch validation (multi-body plan,
 * 2026-12-01). The wire shape mirrors storage: tiptapJson is the
 * versioned-envelope string. The doc is sanitized through the
 * SAME sanitizeDoc the inline first-body path uses, then
 * re-serialized — a doc the shared schema can't parse is rejected,
 * never stored lossy. (The stored-doc fidelity gate lives in
 * prepareBlockPatches: a body whose stored doc doesn't round-trip
 * is never patched at all.)
 */
function validateBody(
  patch: Record<string, unknown>,
  _stored: Record<string, unknown>
): ValidatorResult {
  const raw = patch.tiptapJson;
  if (typeof raw !== "string") {
    return { ok: false, message: "That text could not be saved." };
  }
  const clean = sanitizeDoc(deserializeBodyContent(raw));
  if (!clean) {
    return { ok: false, message: "That text could not be saved." };
  }
  return {
    ok: true,
    fields: { tiptapJson: serializeBodyContent(JSON.stringify(clean)) },
  };
}

const VALIDATORS: Record<
  EditablePhoneBlockType | "body",
  (patch: Record<string, unknown>, stored: Record<string, unknown>) => ValidatorResult
> = {
  quickFacts: validateQuickFacts,
  prosCons: validateProsCons,
  verdict: validateVerdict,
  callout: validateCallout,
  quote: validateQuote,
  image: validateImage,
  gallery: validateGallery,
  body: validateBody,
};

/**
 * Validate + normalize one block's patch data against its stored
 * data and return the merged data to store. Exported for tests.
 */
export function mergeBlockPatchData(
  type: EditablePhoneBlockType | "body",
  patchData: Record<string, unknown>,
  storedData: Record<string, unknown>
): { ok: true; data: Record<string, unknown> } | { ok: false; message: string } {
  const result = VALIDATORS[type](patchData, storedData);
  if (!result.ok) return result;
  const merged: Record<string, unknown> = { ...storedData };
  for (const [key, value] of Object.entries(result.fields)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  // Size cap with ratchet: never let a patch GROW a block past the
  // cap, but a block already over it (desktop data) stays editable
  // as long as the patch doesn't make it bigger.
  const mergedSize = JSON.stringify(merged).length;
  const storedSize = JSON.stringify(storedData).length;
  if (mergedSize > BLOCK_LIMITS.blockBytes && mergedSize > storedSize) {
    return { ok: false, message: "That section is too big to save from the phone." };
  }
  return { ok: true, data: merged };
}

// ---------------------------------------------------------------------
// Patch preparation (baseHash + target checks)
// ---------------------------------------------------------------------

export function prepareBlockPatches(
  blocks: BlockData[],
  bodyIndex: number,
  patches: BlockPatchInput[],
  opts: { force?: boolean } = {}
): PrepareResult {
  const seen = new Set<string>();
  for (const p of patches) {
    if (seen.has(p.id)) {
      return {
        ok: false,
        status: 422,
        code: "overlapping_block_ops",
        message: GENERIC,
        blockId: p.id,
      };
    }
    seen.add(p.id);
  }

  const prepared: PreparedBlockPatch[] = [];
  for (const patch of patches) {
    const idx = blocks.findIndex((b) => b.id === patch.id);
    if (idx < 0) {
      return {
        ok: false,
        status: 422,
        code: "block_not_found",
        message: "That section isn't in this post anymore.",
        blockId: patch.id,
      };
    }
    const block = blocks[idx];
    if (idx === bodyIndex) {
      return {
        ok: false,
        status: 422,
        code: "first_body_uses_body_doc",
        message: GENERIC,
        blockId: patch.id,
      };
    }
    if (!isEditablePhoneBlockType(block.type) && block.type !== "body") {
      return {
        ok: false,
        status: 422,
        code: "block_not_editable",
        message: "That section can only be edited on the computer.",
        blockId: patch.id,
      };
    }
    // Fidelity gate (multi-body plan): a later body whose stored
    // doc doesn't survive the shared-schema round-trip is locked —
    // the phone must never rewrite it through TipTap normalization.
    if (block.type === "body" && !isRoundTripStable(bodyDocOf(block))) {
      return {
        ok: false,
        status: 422,
        code: "block_not_editable",
        message: "That section can only be edited on the computer.",
        blockId: patch.id,
      };
    }
    const storedData = (block.data ?? {}) as unknown as Record<string, unknown>;
    if (!opts.force && hashBlockData(storedData) !== patch.baseHash) {
      return {
        ok: false,
        status: 409,
        code: "stale_block_edit",
        message: "This section changed on another device. Your draft is still here.",
        blockId: patch.id,
      };
    }
    const merged = mergeBlockPatchData(
      block.type as EditablePhoneBlockType | "body",
      patch.data,
      storedData
    );
    if (!merged.ok) {
      return {
        ok: false,
        status: 422,
        code: "invalid_block_data",
        message: merged.message,
        blockId: patch.id,
      };
    }
    prepared.push({ id: patch.id, data: merged.data, hash: hashBlockData(merged.data) });
  }
  return { ok: true, patches: prepared };
}

// ---------------------------------------------------------------------
// restoreBlocks validation (same schemas; hard caps, no ratchet —
// a restored block has no stored counterpart to ratchet against)
// ---------------------------------------------------------------------

const restoreEnvelope = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.record(z.unknown()),
});

/**
 * Validate a block being restored (undo of a removal). Returns an
 * error message or null. Known editable types run their schema
 * against empty stored data (hard caps apply); title/hero/body get
 * light structural checks; unknown types pass with a size cap.
 */
export function validateRestoredBlock(block: unknown): string | null {
  const parsed = restoreEnvelope.safeParse(block);
  if (!parsed.success) return "That section couldn't be restored.";
  const { type, data } = parsed.data;
  if (JSON.stringify(data).length > BLOCK_LIMITS.blockBytes) {
    return "That section couldn't be restored.";
  }
  if (isEditablePhoneBlockType(type)) {
    const merged = mergeBlockPatchData(type, data, {});
    if (!merged.ok) return "That section couldn't be restored.";
    return null;
  }
  switch (type) {
    case "title":
      return typeof data.text === "string" ? null : "That section couldn't be restored.";
    case "body":
      return typeof data.tiptapJson === "string"
        ? null
        : "That section couldn't be restored.";
    case "hero": {
      const url = typeof data.imageUrl === "string" ? data.imageUrl : "";
      return url === "" || isStoredAssetUrl(url)
        ? null
        : "That section couldn't be restored.";
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------
// addBlocks preparation (add-section plan, 2026-12-01)
//
// The phone sends {id, type, afterId?} — never content. The
// server generates the block from the registry default (empty by
// construction, asserted), keeping the client's id so a retried
// add is a safe no-op. Caps gate ADD only (grandfathering):
// singleton types ≤1, total ≤ MAX_PHONE_POST_BLOCKS.
// ---------------------------------------------------------------------

export interface BlockAddInput {
  id: string;
  type: string;
  afterId?: string;
}

export interface PreparedBlockAdd {
  /** The block to insert (or the existing block, for a no-op). */
  block: BlockData;
  /** Anchor the block lands after; null = end of post. */
  afterId: string | null;
  /** Hash of the block's data (returned so the sheet can open). */
  hash: string;
  /** True when the id already existed with the same type (retry). */
  noop: boolean;
}

export type PrepareAddResult =
  | { ok: true; adds: PreparedBlockAdd[] }
  | { ok: false; status: number; code: string; message: string };

function addError(message: string): PrepareAddResult {
  return { ok: false, status: 400, code: "invalid_block_add", message };
}

export function prepareBlockAdds(
  blocks: BlockData[],
  adds: BlockAddInput[]
): PrepareAddResult {
  const titleIndex = blocks.findIndex((b) => b.type === "title");
  const heroIndex = blocks.findIndex((b) => b.type === "hero");
  const prefixEnd = Math.max(titleIndex, heroIndex);

  const byId = new Map<string, BlockData>();
  for (const b of blocks) {
    if (typeof b.id === "string" && b.id) byId.set(b.id, b);
  }
  const typeCounts = new Map<string, number>();
  for (const b of blocks) {
    typeCounts.set(b.type, (typeCounts.get(b.type) ?? 0) + 1);
  }

  const prepared: PreparedBlockAdd[] = [];
  const preparedById = new Map<string, PreparedBlockAdd>();
  let newCount = 0;

  for (const add of adds) {
    // Idempotent retry: same id + same type = success no-op;
    // same id + different type = 422 (consensus call).
    const existing = byId.get(add.id) ?? preparedById.get(add.id)?.block;
    if (existing) {
      if (existing.type !== add.type) {
        return {
          ok: false,
          status: 422,
          code: "duplicate_block_id",
          message: GENERIC,
        };
      }
      prepared.push({
        block: existing,
        afterId: add.afterId ?? null,
        hash: hashBlockData(existing.data),
        noop: true,
      });
      continue;
    }

    if (!isEditablePhoneBlockType(add.type) && add.type !== "body") {
      return addError("That kind of section can't be added from the phone.");
    }
    const def = getBlockDefinition(add.type);
    if (
      (PHONE_SINGLETON_BLOCK_TYPES as readonly string[]).includes(add.type) &&
      (typeCounts.get(add.type) ?? 0) >= 1
    ) {
      return addError(`This post already has a ${def.label} section.`);
    }
    // Body cap (multi-body plan): phone adds only; over-cap posts
    // stay editable/removable (grandfathering).
    if (
      add.type === "body" &&
      (typeCounts.get("body") ?? 0) >= MAX_PHONE_BODY_BLOCKS
    ) {
      return addError("This post already has as many text sections as the app allows.");
    }
    if (blocks.length + newCount + 1 > MAX_PHONE_POST_BLOCKS) {
      return addError("This post has as many sections as the app allows.");
    }

    let afterId: string | null = null;
    if (add.afterId !== undefined) {
      const anchorIdx = blocks.findIndex((b) => b.id === add.afterId);
      const anchorIsNewAdd = preparedById.has(add.afterId);
      if (anchorIdx < 0 && !anchorIsNewAdd) {
        return addError("That section couldn't be added there.");
      }
      // New sections land in the movable region (after the
      // title+hero prefix), never inside it.
      if (anchorIdx >= 0 && anchorIdx < prefixEnd) {
        return addError("That section couldn't be added there.");
      }
      afterId = add.afterId;
    }

    // Body clamp (multi-body plan): a new body may never land
    // above the pinned first body — an anchor at or before it
    // resolves to immediately after it, so the inline slot's
    // identity can never change. No clamp when no body exists.
    if (add.type === "body" && afterId !== null) {
      const firstBodyIndex = blocks.findIndex((b) => b.type === "body");
      if (firstBodyIndex >= 0) {
        const anchorIdx = blocks.findIndex((b) => b.id === afterId);
        if (anchorIdx >= 0 && anchorIdx <= firstBodyIndex) {
          const firstBodyId = blocks[firstBodyIndex].id;
          if (typeof firstBodyId === "string" && firstBodyId) {
            afterId = firstBodyId;
          }
        }
      }
    }

    const block: BlockData = { ...def.getDefaultData(), id: add.id };
    // A non-empty default going live on a published post is the
    // runner-up scary failure — assert emptiness + schema here so
    // a registry change can never slip one through.
    if (!isBlockDataEmpty(block) || validateRestoredBlock(block) !== null) {
      return { ok: false, status: 500, code: "server_error", message: GENERIC };
    }

    const entry: PreparedBlockAdd = {
      block,
      afterId,
      hash: hashBlockData(block.data),
      noop: false,
    };
    prepared.push(entry);
    preparedById.set(add.id, entry);
    typeCounts.set(add.type, (typeCounts.get(add.type) ?? 0) + 1);
    newCount += 1;
  }

  return { ok: true, adds: prepared };
}
