"use client";

// Phone post editor (/m/posts/[id], migration 0042).
//
// Same TipTap extension set as desktop (buildExtensions) with a slim
// keyboard-docked toolbar. Drafts autosave; published posts save
// explicitly so half-typed text never goes live. Every change is
// backed up to localStorage first (lib/drafts) so a dead connection
// or a killed tab loses nothing. Conflicts (409) resolve with one
// tap — keep mine / use the computer version — never a merge UI.

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEditor, EditorContent } from "@tiptap/react";
import { buildExtensions } from "@/lib/editor/extensions";
import { writeDraft, readDraft, clearDraft, getAllDraftKeys } from "@/lib/drafts";
import { downscaleImageFile } from "@/lib/client/downscale-image";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import PhotoField from "@/components/shared/PhotoField";
import PhotoLibraryPicker from "@/components/shared/PhotoLibraryPicker";
import { photoUrl, photoVariantPath } from "@/lib/itinerary-photos-shared";
import type { MobilePostDetail } from "@/lib/mobile-api/posts";
import {
  buildPhonePreviewBlocks,
  classifyBodyRoles,
  parseMobilePostContent,
  type TipTapDoc,
} from "@/lib/posts/mobile-content";
import type { BlockData } from "@/types/blocks";
import type { PostPreviewSnapshot } from "./MobilePostPreviewOverlay";
import BlockEditSheet from "./blocks/BlockEditSheet";
import PostDetailsSheet, {
  type PostDetailsValues,
} from "./PostDetailsSheet";
import {
  fmtZonedDateTime,
  isoToZonedInputValue,
  zonedInputValueToIso,
} from "@/lib/client/datetime-local";
import EditorToolbar from "./EditorToolbar";
import { hashBlockData } from "@/lib/blocks/block-hash";
import {
  flushDecision,
  stageRemoval,
  unstageRemoval,
  pendingRemovalIds,
  clearSentRemovals,
  type StagedRemovals,
} from "@/lib/client/post-editor-save";
import {
  blockDraftKey,
  orphanedBlockDraftKeys,
} from "@/lib/client/block-drafts";
import { blockPreview } from "@/lib/blocks/block-preview";
import { getBlockDefinition, isBlockDataEmpty } from "@/lib/blocks/registry";
import {
  EDITABLE_PHONE_BLOCK_TYPES,
  isEditablePhoneBlockType,
  MAX_PHONE_BODY_BLOCKS,
  PHONE_SINGLETON_BLOCK_TYPES,
} from "@/lib/blocks/limits";
import {
  AlignLeft,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Heading2,
  History,
  Image as ImageIcon,
  ListChecks,
  Megaphone,
  MessageSquare,
  Plus,
  Scale,
  Star,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { Chip } from "@/components/ui/Chip";
import { BackLink } from "@/components/ui/BackLink";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_DANGER_SOLID, CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";

/*
 * UI polish pass (2026-11-30): block-type icons for the sections
 * list. The registry's emoji `icon` strings stay for desktop
 * (BlockEditor/TemplateCreator); /m maps types to lucide glyphs
 * here so desktop is untouched. Icons are decorative — labels
 * carry the meaning.
 */
const BLOCK_ICONS: Record<string, LucideIcon> = {
  title: Heading2,
  body: AlignLeft,
  hero: ImageIcon,
  image: ImageIcon,
  gallery: Camera,
  quickFacts: Zap,
  quote: MessageSquare,
  prosCons: Scale,
  verdict: Star,
  callout: Megaphone,
};

// Preview overlay loads on demand (idle-prefetched below) so the
// editor's first paint never pays for the renderers.
const MobilePostPreviewOverlay = dynamic(
  () => import("./MobilePostPreviewOverlay"),
  { ssr: false }
);

type SaveState = "saved" | "saving" | "phone" | "review" | "dirty";

// Result of one add-body attempt (pass1-itinerary R9).
type AddBodyResult =
  | { ok: true }
  | { ok: false; error: string; editorError?: string };

interface LocalDraft {
  title: string;
  doc: TipTapDoc | null;
  featuredPath: string | null;
  baseRevision: number;
  updatedAt: number;
  /** Full local blocks when section edits are unsynced. */
  blocks?: BlockData[] | null;
  /** Section removals staged on a published post, awaiting the
   * explicit Save (pass1-r1 R14); absent in older drafts. */
  removedBlocks?: { block: BlockData; index: number; label: string }[] | null;
  /** Post meta (parity slice B); absent in drafts from older builds. */
  excerpt?: string;
  instagramUrl?: string;
  youtubeUrl?: string;
  tags?: string[];
}

const PILL: Record<SaveState, string> = {
  saving: "Saving…",
  saved: "Saved",
  phone: "Saved on this phone, will sync",
  review: "Needs review",
  dirty: "Not saved yet",
};


// ------------------------------------------------------------------
// Reorder helpers (add-section plan, Slice 2). Pure functions of
// the local blocks array; the server re-validates every move
// (validateBlockMove) — these only decide what the chevrons offer.
// Movable region = after the title+hero prefix. The first body is
// never a subject and no body may land above it. Unknown types
// are never subjects. A chevron disables when its anchor block
// has no real id (synthetic-id blocks can't be addressed).
// ------------------------------------------------------------------

function computeMove(
  list: BlockData[],
  id: string,
  direction: "up" | "down"
): { afterId: string; inverseAfterId: string | null } | null {
  const idx = list.findIndex((b) => b.id === id);
  if (idx < 0) return null;
  const titleIndex = list.findIndex((b) => b.type === "title");
  const heroIndex = list.findIndex((b) => b.type === "hero");
  const prefixEnd = Math.max(titleIndex, heroIndex);
  const firstBodyIndex = list.findIndex((b) => b.type === "body");
  const subject = list[idx];
  if (idx <= prefixEnd || idx === firstBodyIndex) return null;
  if (subject.type !== "body" && !isEditablePhoneBlockType(subject.type)) {
    return null;
  }
  const idOf = (b: BlockData | undefined): string | null =>
    b && typeof b.id === "string" && b.id ? b.id : null;
  const inverseAfterId = idx > 0 ? idOf(list[idx - 1]) : null;
  if (direction === "up") {
    if (idx - 1 <= prefixEnd) return null; // already at region top
    const afterId = idOf(list[idx - 2]);
    if (!afterId) return null;
    if (subject.type === "body" && idx - 2 < firstBodyIndex) return null;
    return { afterId, inverseAfterId };
  }
  const afterId = idOf(list[idx + 1]);
  if (!afterId) return null;
  return { afterId, inverseAfterId };
}

function applyLocalMove(
  list: BlockData[],
  id: string,
  afterId: string
): BlockData[] {
  const from = list.findIndex((b) => b.id === id);
  if (from < 0) return list;
  const next = [...list];
  const [subject] = next.splice(from, 1);
  const at = next.findIndex((b) => b.id === afterId);
  if (at < 0) return list;
  next.splice(at + 1, 0, subject);
  return next;
}

export default function MobilePostEditor({
  initial,
  readOnlyContent,
}: {
  initial: MobilePostDetail;
  readOnlyContent?: React.ReactNode;
}) {
  const router = useRouter();
  const postId = initial.post.id;
  const editable = initial.editable;
  const draftKey = `post-draft:${postId}`;

  const [title, setTitle] = useState(initial.post.title);
  const [featuredPath, setFeaturedPath] = useState<string | null>(
    initial.featuredPath
  );
  const [status, setStatus] = useState(initial.post.status);
  // Post meta (parity slice B): excerpt, social links, tags —
  // edited in the details sheet, carried by the save engine.
  const [excerpt, setExcerpt] = useState(initial.post.excerpt ?? "");
  const [instagramUrl, setInstagramUrl] = useState(
    initial.post.instagramUrl ?? ""
  );
  const [youtubeUrl, setYoutubeUrl] = useState(initial.post.youtubeUrl ?? "");
  const [tags, setTags] = useState<string[]>(initial.post.tags ?? []);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Scheduling (parity slice B).
  const [scheduledAt, setScheduledAt] = useState<string | null>(
    initial.post.scheduledAt
  );
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleValue, setScheduleValue] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [conflict, setConflict] = useState<{ currentRevision: number } | null>(
    null
  );
  const [restorePrompt, setRestorePrompt] = useState<LocalDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [failedUpload, setFailedUpload] = useState<File | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [imageSheetOpen, setImageSheetOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [lockedOpen, setLockedOpen] = useState(false);
  const [lockedSections, setLockedSections] = useState(
    initial.lockedSections ?? []
  );
  const [removedToast, setRemovedToast] = useState<{
    label: string;
    block: BlockData;
    index: number;
  } | null>(null);
  const removedToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Blocks-editable plan: the editor keeps a local copy of the
  // post's blocks so section sheets can open, preview, and commit
  // without a round trip. Server hashes track what the server
  // last acknowledged; dirty entries are committed sheet edits
  // awaiting save (baseHash = server hash at first commit).
  const [blocks, setBlocks] = useState<BlockData[] | null>(() => {
    const parsed = parseMobilePostContent(initial.post.content);
    return parsed.kind === "blocks" ? parsed.blocks : null;
  });
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const serverBlockHashesRef = useRef<Map<string, string>>(
    new Map(
      (blocks ?? [])
        .filter((b) => typeof b.id === "string")
        .map((b) => [b.id as string, hashBlockData(b.data)])
    )
  );
  const dirtyBlocksRef = useRef<
    Map<string, { data: Record<string, unknown>; baseHash: string; hash: string }>
  >(new Map());
  // Section removals staged on a published post (pass1-r1 R14):
  // the block is already out of the local list; its id rides the
  // next explicit Save as removeBlockIds, so removing a section
  // never flushes half-typed text live. Drafts remove
  // immediately (autosave), as before.
  const pendingRemovalsRef = useRef<StagedRemovals<BlockData>>(new Map());
  const [sheetBlockId, setSheetBlockId] = useState<string | null>(null);
  const sheetBlockIdRef = useRef<string | null>(null);
  sheetBlockIdRef.current = sheetBlockId;
  // A text section whose add request has not landed yet
  // (pass1-itinerary R9): the placeholder stays in the local
  // list and the sheet stays open with the typed text, so a
  // failed add is retryable (Try again / Done) instead of
  // rolling back into an orphaned localStorage stash.
  const [pendingAdd, setPendingAdd] = useState<{
    id: string;
    error: string;
  } | null>(null);
  const pendingAddRef = useRef<{ id: string; error: string } | null>(null);
  pendingAddRef.current = pendingAdd;
  const [retryingAdd, setRetryingAdd] = useState(false);
  const addRetryPromiseRef = useRef<Promise<boolean> | null>(null);
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [addingType, setAddingType] = useState<string | null>(null);
  // Reorder queue (Slice 2): chevron taps apply optimistically and
  // serialize; the snapshot is the pre-burst order for rollback.
  const moveQueueRef = useRef<{ id: string; afterId: string }[]>([]);
  const moveInFlightRef = useRef(false);
  const moveSnapshotRef = useRef<BlockData[] | null>(null);
  const [moveToast, setMoveToast] = useState<{
    label: string;
    id: string;
    afterId: string;
  } | null>(null);
  const moveToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [removedThisSession, setRemovedThisSession] = useState<
    { block: BlockData; index: number; label: string }[]
  >([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateSaved, setTemplateSaved] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templateKey, setTemplateKey] = useState<string>(() => crypto.randomUUID());
  const [kbOffset, setKbOffset] = useState(0);
  const [previewSnapshot, setPreviewSnapshot] =
    useState<PostPreviewSnapshot | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRootRef = useRef<HTMLDivElement>(null);
  const pendingSnapshotRef = useRef<PostPreviewSnapshot | null>(null);
  const previewPushedRef = useRef(false);
  const saveStateRef = useRef<SaveState>("saved");

  const revisionRef = useRef(initial.post.revision);
  const titleRef = useRef(title);
  const featuredRef = useRef(featuredPath);
  const statusRef = useRef(status);
  const lastHashRef = useRef<string>("");
  // Hash of the body doc as last known on the server. The doc is
  // only sent when it differs (dirty-only body send, templates
  // plan Slice 2) so an open-and-save never rewrites an untouched
  // body through TipTap normalization.
  const serverDocHashRef = useRef<string>(
    initial.doc ? JSON.stringify(initial.doc) : ""
  );
  const lastKeyRef = useRef<{ hash: string; key: string } | null>(null);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const composingRef = useRef(false);
  const conflictRef = useRef(false);
  const resolveNextRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const metaRef = useRef<PostDetailsValues>({
    excerpt,
    instagramUrl,
    youtubeUrl,
    tags,
  });
  metaRef.current = { excerpt, instagramUrl, youtubeUrl, tags };
  // Meta as last known on the server — fields are only sent when
  // they differ (dirty-only, like the body doc).
  const serverMetaRef = useRef<PostDetailsValues>({
    excerpt: initial.post.excerpt ?? "",
    instagramUrl: initial.post.instagramUrl ?? "",
    youtubeUrl: initial.post.youtubeUrl ?? "",
    tags: initial.post.tags ?? [],
  });

  titleRef.current = title;
  featuredRef.current = featuredPath;
  statusRef.current = status;
  saveStateRef.current = saveState;
  const previewOpen = previewSnapshot !== null;

  const editor = useEditor({
    immediatelyRender: false,
    extensions: buildExtensions({
      forEditor: true,
      placeholder: "Start writing…",
    }),
    content: editable ? (initial.doc as any) : "",
    editable,
    editorProps: {
      attributes: {
        class:
          "prose prose-sm max-w-none min-h-[300px] px-3 py-3 focus:outline-none",
      },
    },
    onUpdate: () => {
      markDirty();
    },
  });

  // ------------------------------------------------------------------
  // Save engine
  // ------------------------------------------------------------------

  const currentPayload = useCallback(() => {
    const doc =
      editable && editor ? (editor.getJSON() as TipTapDoc) : undefined;
    // Dirty-only body send: omit the doc when it matches what the
    // server already has, so title/cover saves never rewrite the
    // body (and locked sections are never in the payload at all).
    const docDirty =
      doc !== undefined && JSON.stringify(doc) !== serverDocHashRef.current;
    const dirty = [...dirtyBlocksRef.current.entries()];
    const meta = metaRef.current;
    const srvMeta = serverMetaRef.current;
    return {
      title: titleRef.current,
      doc: docDirty ? doc : undefined,
      featuredImage: featuredRef.current,
      ...(meta.excerpt !== srvMeta.excerpt ? { excerpt: meta.excerpt } : {}),
      ...(meta.instagramUrl !== srvMeta.instagramUrl
        ? { instagramUrl: meta.instagramUrl }
        : {}),
      ...(meta.youtubeUrl !== srvMeta.youtubeUrl
        ? { youtubeUrl: meta.youtubeUrl }
        : {}),
      ...(JSON.stringify(meta.tags) !== JSON.stringify(srvMeta.tags)
        ? { tagNames: meta.tags }
        : {}),
      ...(dirty.length > 0
        ? {
            blockPatches: dirty.map(([id, e]) => ({
              id,
              baseHash: e.baseHash,
              data: e.data,
            })),
          }
        : {}),
      // Removals staged on a published post ride the explicit
      // Save in the same atomic PATCH as the typing (R14).
      ...(pendingRemovalsRef.current.size > 0
        ? { removeBlockIds: pendingRemovalIds(pendingRemovalsRef.current) }
        : {}),
    };
  }, [editable, editor]);

  const writeLocal = useCallback(() => {
    const payload = currentPayload();
    const local: LocalDraft = {
      title: payload.title,
      doc: payload.doc ?? null,
      featuredPath: payload.featuredImage,
      baseRevision: revisionRef.current,
      updatedAt: Date.now(),
      blocks:
        dirtyBlocksRef.current.size > 0 ||
        pendingRemovalsRef.current.size > 0
          ? blocksRef.current
          : null,
      removedBlocks:
        pendingRemovalsRef.current.size > 0
          ? [...pendingRemovalsRef.current.values()]
          : null,
      excerpt: metaRef.current.excerpt,
      instagramUrl: metaRef.current.instagramUrl,
      youtubeUrl: metaRef.current.youtubeUrl,
      tags: metaRef.current.tags,
    };
    writeDraft(draftKey, local);
  }, [currentPayload, draftKey]);

  const doSave = useCallback(
    async (opts: { keepalive?: boolean } = {}): Promise<boolean> => {
      if (!mountedRef.current) return false;
      if (conflictRef.current) return false;
      if (composingRef.current) {
        queuedRef.current = true;
        return false;
      }
      if (inFlightRef.current) {
        queuedRef.current = true;
        return false;
      }
      const payload = currentPayload();
      const hash = JSON.stringify(payload);
      if (hash === lastHashRef.current) {
        setSaveState("saved");
        return true;
      }
      // Reuse the idempotency key only for an exact retry.
      const key =
        lastKeyRef.current?.hash === hash
          ? lastKeyRef.current.key
          : crypto.randomUUID();
      lastKeyRef.current = { hash, key };

      inFlightRef.current = true;
      setSaveState("saving");
      try {
        const res = await fetch(`/api/m/posts/${postId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          },
          body: JSON.stringify({
            expectedRevision: revisionRef.current,
            ...payload,
            ...(resolveNextRef.current ? { resolveConflict: true } : {}),
          }),
          keepalive: opts.keepalive ?? false,
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.revision) {
          revisionRef.current = data.revision;
          lastHashRef.current = hash;
          if (payload.doc !== undefined) {
            serverDocHashRef.current = JSON.stringify(payload.doc);
          }
          // Adopt server-acknowledged block hashes; clear dirty
          // entries only when the sent hash is still current
          // (clean-marking by sent-hash equality — a sheet commit
          // during this save stays dirty for the next one).
          if (data.blockHashes && typeof data.blockHashes === "object") {
            for (const [id, h] of Object.entries(data.blockHashes)) {
              if (typeof h === "string") serverBlockHashesRef.current.set(id, h);
            }
          }
          if (payload.blockPatches) {
            for (const sent of payload.blockPatches) {
              const entry = dirtyBlocksRef.current.get(sent.id);
              if (entry && entry.hash === hashBlockData(sent.data)) {
                dirtyBlocksRef.current.delete(sent.id);
              }
            }
          }
          // Staged removals the server just applied are done; one
          // staged during this save stays pending for the next.
          if (payload.removeBlockIds) {
            clearSentRemovals(
              pendingRemovalsRef.current,
              payload.removeBlockIds
            );
            for (const id of payload.removeBlockIds) {
              serverBlockHashesRef.current.delete(id);
            }
          }
          // Adopt the server's normalized meta (parity slice B):
          // empty excerpt/links come back as null, tags as the
          // stored spellings.
          if ("excerpt" in data || "tags" in data) {
            const nextMeta: PostDetailsValues = {
              excerpt: typeof data.excerpt === "string" ? data.excerpt : "",
              instagramUrl:
                typeof data.instagramUrl === "string" ? data.instagramUrl : "",
              youtubeUrl:
                typeof data.youtubeUrl === "string" ? data.youtubeUrl : "",
              tags: Array.isArray(data.tags) ? data.tags : metaRef.current.tags,
            };
            serverMetaRef.current = nextMeta;
            setExcerpt(nextMeta.excerpt);
            setInstagramUrl(nextMeta.instagramUrl);
            setYoutubeUrl(nextMeta.youtubeUrl);
            setTags(nextMeta.tags);
          }
          // The sent payload's hash includes blockPatches; the
          // clean-state payload (nothing dirty) hashes differently,
          // so without this the next flush would fire a no-op save
          // and bump the revision. When nothing changed during the
          // save, re-seed with the clean payload hash.
          const cleanNow = currentPayload();
          if (
            !cleanNow.blockPatches &&
            !cleanNow.removeBlockIds &&
            cleanNow.doc === undefined &&
            cleanNow.excerpt === undefined &&
            cleanNow.instagramUrl === undefined &&
            cleanNow.youtubeUrl === undefined &&
            cleanNow.tagNames === undefined &&
            cleanNow.title === payload.title &&
            cleanNow.featuredImage === payload.featuredImage
          ) {
            lastHashRef.current = JSON.stringify(cleanNow);
          }
          if (Array.isArray(data.lockedSections)) {
            setLockedSections(data.lockedSections);
          }
          resolveNextRef.current = false;
          clearDraft(draftKey);
          if (mountedRef.current) setSaveState("saved");
          return true;
        }
        if (
          res.status === 409 &&
          (data?.error?.code === "stale_edit" ||
            data?.error?.code === "stale_block_edit")
        ) {
          conflictRef.current = true;
          if (mountedRef.current) {
            setConflict({
              currentRevision: Number(data.error.fields?.currentRevision ?? 0),
            });
            setSaveState("review");
          }
          return false;
        }
        if (res.status === 401) {
          if (mountedRef.current) {
            setError("Your session timed out. Sign in to finish saving.");
            setSaveState("phone");
          }
          return false;
        }
        if (mountedRef.current) {
          setSaveState("phone");
          if (data?.error?.message) setError(data.error.message);
        }
        return false;
      } catch {
        if (mountedRef.current) setSaveState("phone");
        return false;
      } finally {
        inFlightRef.current = false;
        if (queuedRef.current && mountedRef.current && !conflictRef.current) {
          queuedRef.current = false;
          void doSave();
        }
      }
    },
    [currentPayload, draftKey, postId]
  );

  const markDirty = useCallback(() => {
    if (localTimerRef.current) clearTimeout(localTimerRef.current);
    localTimerRef.current = setTimeout(writeLocal, 300);
    if (statusRef.current === "published") {
      setSaveState((s) => (s === "review" ? s : "dirty"));
      return;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => void doSave(), 2000);
  }, [doSave, writeLocal]);

  // Keep the latest markDirty reachable from the editor's onUpdate
  // (created before markDirty existed).
  const markDirtyRef = useRef(markDirty);
  markDirtyRef.current = markDirty;

  // Serialize an action behind the save engine (pass1-r1 R14):
  // wait out any in-flight save, flush pending edits, and report
  // success only when the server holds the latest text at
  // revisionRef. Publish used to proceed on a queued or failed
  // save and trip a spurious "changed on another device" 409
  // (or publish stale text). The proceed/retry/blocked call is
  // flushDecision (lib/client/post-editor-save, unit-tested).
  const flushSaves = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 20; attempt++) {
      for (let i = 0; i < 30 && inFlightRef.current; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (inFlightRef.current) return false;
      if (conflictRef.current) return false;
      const saved = await doSave();
      const decision = flushDecision({
        saved,
        conflict: conflictRef.current,
        inFlight: inFlightRef.current,
        queued: queuedRef.current,
        composing: composingRef.current,
      });
      if (decision === "proceed") return true;
      if (decision === "blocked") return false;
      // "retry": a save is on the wire (or deferred by IME
      // composition) — wait a beat and flush again.
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  }, [doSave]);

  // Rebuild dirty-block entries by comparing a blocks array
  // against the server-acknowledged hashes (local-draft restore).
  const rebuildDirtyBlocks = useCallback((next: BlockData[]) => {
    dirtyBlocksRef.current.clear();
    // The first body is owned by the inline doc path — never a
    // blockPatch (one writer per block). Later bodies rebuild
    // like the other sheet types (multi-body plan).
    const firstBodyId = next.find((b) => b.type === "body")?.id;
    for (const b of next) {
      if (typeof b.id !== "string") continue;
      if (!isEditablePhoneBlockType(b.type) && b.type !== "body") continue;
      if (b.id === firstBodyId) continue;
      const serverHash = serverBlockHashesRef.current.get(b.id);
      const h = hashBlockData(b.data);
      if (serverHash && serverHash !== h) {
        dirtyBlocksRef.current.set(b.id, {
          data: b.data as unknown as Record<string, unknown>,
          baseHash: serverHash,
          hash: h,
        });
      }
    }
  }, []);

  // Adopt a freshly fetched server state wholesale (conflict
  // resolution "use computer version").
  const adoptServerBlocks = useCallback(
    (content: string) => {
      const parsed = parseMobilePostContent(content);
      if (parsed.kind === "blocks") {
        setBlocks(parsed.blocks);
        serverBlockHashesRef.current = new Map(
          parsed.blocks
            .filter((b) => typeof b.id === "string")
            .map((b) => [b.id as string, hashBlockData(b.data)])
        );
      } else {
        setBlocks(null);
        serverBlockHashesRef.current = new Map();
      }
      dirtyBlocksRef.current.clear();
      // Adopted server state wins wholesale — staged removals
      // against the old list must not ride a later save.
      pendingRemovalsRef.current.clear();
      // A pending add whose placeholder the adopted state
      // does not carry is gone with it (R9) — don't keep
      // retry state pointing at a block that no longer
      // exists locally.
      setPendingAdd((cur) => {
        if (!cur) return cur;
        if (parsed.kind !== "blocks") return null;
        return parsed.blocks.some((b) => b.id === cur.id) ? cur : null;
      });
    },
    []
  );

  // ------------------------------------------------------------------
  // Mount: local-draft restore + conflict-loser pruning
  // ------------------------------------------------------------------

  useEffect(() => {
    mountedRef.current = true;
    // Prune conflict losers older than 30 days.
    try {
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const prefix = `myahtravels:draft:post-draft:${postId}:conflict:`;
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const ts = Number(k.slice(prefix.length));
        if (Number.isFinite(ts) && ts < cutoff) localStorage.removeItem(k);
      }
    } catch {
      // storage unavailable — nothing to prune
    }

    // Seed the clean-payload hash from the server state so a
    // no-change save (pagehide flush, visibility save) is a true
    // no-op. Without this the first flush of every mount bumps
    // the revision, and a reload that rendered before the flush
    // landed restores the local draft against a stale revision
    // and poisons the session with a spurious conflict.
    lastHashRef.current = JSON.stringify({
      title: titleRef.current,
      doc: undefined,
      featuredImage: featuredRef.current,
    });

    const local = readDraft<LocalDraft>(draftKey);
    if (local && local.updatedAt) {
      if (local.baseRevision === initial.post.revision) {
        // Unsynced edits from this phone on top of the current server
        // state — restore silently and let autosave sync them.
        setTitle(local.title);
        setFeaturedPath(local.featuredPath);
        if (local.excerpt !== undefined) setExcerpt(local.excerpt);
        if (local.instagramUrl !== undefined) setInstagramUrl(local.instagramUrl);
        if (local.youtubeUrl !== undefined) setYoutubeUrl(local.youtubeUrl);
        if (local.tags !== undefined) setTags(local.tags);
        if (editable && local.doc && editor) {
          editor.commands.setContent(local.doc as any);
        }
        if (local.blocks) {
          setBlocks(local.blocks);
          rebuildDirtyBlocks(local.blocks);
        }
        if (local.removedBlocks) {
          for (const e of local.removedBlocks) {
            if (typeof e.block.id === "string") {
              stageRemoval(pendingRemovalsRef.current, e.block.id, e);
            }
          }
          setRemovedThisSession((prev) => [
            ...prev,
            ...local.removedBlocks!.filter((e) => !isBlockDataEmpty(e.block)),
          ]);
        }
        setTimeout(() => markDirtyRef.current(), 0);
      } else {
        setRestorePrompt(local);
      }
    }

    // Prune orphaned sheet stashes (pass1-itinerary R9): a
    // `post:{id}:block:{blockId}` draft whose block is in
    // neither the server post nor the restored local draft
    // can never be read again — delete it instead of
    // leaking the key forever. Live blocks' stashes
    // (BaseHash-gated restore) are untouched; no sheet is
    // open at load.
    try {
      const liveBlockIds = new Set<string>();
      for (const b of blocksRef.current ?? []) {
        if (typeof b.id === "string") liveBlockIds.add(b.id);
      }
      for (const b of local?.blocks ?? []) {
        if (typeof b.id === "string") liveBlockIds.add(b.id);
      }
      for (const key of orphanedBlockDraftKeys(
        getAllDraftKeys(),
        postId,
        liveBlockIds,
        null
      )) {
        clearDraft(key);
      }
    } catch {
      // storage unavailable — nothing to prune
    }

    const onVis = () => {
      if (document.visibilityState === "hidden") {
        writeLocal();
        if (statusRef.current !== "published") {
          void doSave({ keepalive: true });
        }
      } else if (statusRef.current !== "published") {
        void doSave();
      }
    };
    const onHide = () => {
      writeLocal();
      if (statusRef.current !== "published") void doSave({ keepalive: true });
    };
    const onOnline = () => {
      if (statusRef.current !== "published") void doSave();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("online", onOnline);
    return () => {
      // Flush pending edits before unmounting — SPA navigation
      // doesn't fire pagehide, so without this the last seconds of
      // typing only survive in the local net (preview plan Slice
      // 0.2). Guarded to actual pending work so the editor
      // null→instance transition can't clobber the local net with
      // an empty doc. Published posts never flush (explicit save).
      const hasPending =
        saveTimerRef.current !== null ||
        localTimerRef.current !== null ||
        saveStateRef.current !== "saved";
      if (hasPending) {
        try {
          writeLocal();
          if (statusRef.current !== "published") {
            void doSave({ keepalive: true }).catch(() => {});
          }
        } catch {
          // Editor already torn down — the local net from the last
          // change still holds the text.
        }
      }
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("online", onOnline);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (localTimerRef.current) clearTimeout(localTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // IME composition: never autosave mid-composition (Gboard).
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const start = () => {
      composingRef.current = true;
    };
    const end = () => {
      composingRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        void doSave();
      }
    };
    dom.addEventListener("compositionstart", start);
    dom.addEventListener("compositionend", end);
    return () => {
      dom.removeEventListener("compositionstart", start);
      dom.removeEventListener("compositionend", end);
    };
  }, [editor, doSave]);

  // Keyboard-docked toolbar offset via visualViewport.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const offset = Math.max(
        0,
        window.innerHeight - vv.height - vv.offsetTop
      );
      setKbOffset(offset);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  // Keep the caret clear of the docked toolbar.
  useEffect(() => {
    const prev = document.documentElement.style.scrollPaddingBottom;
    document.documentElement.style.scrollPaddingBottom = "150px";
    return () => {
      document.documentElement.style.scrollPaddingBottom = prev;
    };
  }, []);

  // ------------------------------------------------------------------
  // Preview overlay (preview plan Slice 2)
  //
  // A one-time snapshot of the editor state rendered full-screen
  // with the real public components — unsaved edits included. Open
  // state is derived from the #preview hash sentinel only, so the
  // Android back button closes the overlay instead of leaving the
  // editor. The editor stays mounted underneath (inert), so scroll
  // and caret survive the round trip.
  // ------------------------------------------------------------------

  const syncPreviewFromHash = useCallback(() => {
    if (window.location.hash === "#preview" && pendingSnapshotRef.current) {
      setPreviewSnapshot(pendingSnapshotRef.current);
    } else {
      // A snapshot-less #preview (forward button after close, a
      // pasted URL into this tab) is meaningless — strip it so the
      // Preview button's double-open guard can't go dead (parity
      // pass, 2026-12-01).
      if (window.location.hash === "#preview") {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search
        );
      }
      setPreviewSnapshot(null);
      pendingSnapshotRef.current = null;
      previewPushedRef.current = false;
    }
  }, []);

  useEffect(() => {
    // Reload while previewing (or a pasted #preview URL): strip the
    // sentinel instead of opening an overlay with no snapshot.
    if (window.location.hash === "#preview") {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    }
    window.addEventListener("popstate", syncPreviewFromHash);
    window.addEventListener("hashchange", syncPreviewFromHash);
    return () => {
      window.removeEventListener("popstate", syncPreviewFromHash);
      window.removeEventListener("hashchange", syncPreviewFromHash);
      // Don't leave a dangling sentinel behind on unmount.
      if (window.location.hash === "#preview") {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search
        );
      }
    };
  }, [syncPreviewFromHash]);

  // Editor underneath is inert while the overlay is open.
  useEffect(() => {
    const el = editorRootRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = previewOpen || sheetBlockId !== null;
  }, [previewOpen, sheetBlockId]);

  // Idle-prefetch the overlay chunk so the first Preview tap is instant.
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => {
        void import("./MobilePostPreviewOverlay");
      });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => {
      void import("./MobilePostPreviewOverlay");
    }, 2000);
    return () => window.clearTimeout(t);
  }, []);

  function buildPreviewSnapshot(): PostPreviewSnapshot {
    const featuredImageUrl = featuredRef.current
      ? photoUrl(featuredRef.current)
      : null;
    const bodyDoc =
      editable && editor ? (editor.getJSON() as TipTapDoc) : null;
    let blocks: BlockData[] | null = null;
    const parsed = parseMobilePostContent(initial.post.content);
    if (parsed.kind === "blocks") {
      // Prefer the live local blocks (section edits included) so
      // the preview shows exactly what a save would store.
      const baseBlocks = blocksRef.current ?? parsed.blocks;
      blocks = buildPhonePreviewBlocks({
        baseBlocks,
        bodyBlockId: editable ? parsed.blocks[parsed.bodyIndex].id : null,
        bodyDoc,
        title: titleRef.current,
        featuredImageUrl,
      });
    } else if (parsed.kind === "legacy-doc") {
      // The public site can't render bare docs today; wrap the doc
      // in a body block so she still sees her words in preview.
      blocks = buildPhonePreviewBlocks({
        baseBlocks: [
          { id: "preview-title", type: "title", data: { text: titleRef.current, level: 1 } },
          { id: "preview-body", type: "body", data: { tiptapJson: "" } },
        ],
        bodyBlockId: "preview-body",
        bodyDoc: bodyDoc ?? parsed.doc,
        title: titleRef.current,
        featuredImageUrl,
      });
    } else {
      // Desktop layout: preserve every block, sync title/hero only.
      try {
        const raw = JSON.parse(initial.post.content) as { blocks?: BlockData[] };
        if (Array.isArray(raw.blocks)) {
          blocks = buildPhonePreviewBlocks({
            baseBlocks: raw.blocks,
            bodyBlockId: null,
            bodyDoc: null,
            title: titleRef.current,
            featuredImageUrl,
          });
        }
      } catch {
        blocks = null;
      }
    }
    const dirty = saveStateRef.current !== "saved";
    const pillText =
      statusRef.current === "published"
        ? dirty
          ? "Preview · not published yet"
          : "Live on your site"
        : dirty
          ? "Preview · unsaved changes"
          : "Preview — not live yet";
    return {
      title: titleRef.current,
      dateString: initial.post.publishedAt ?? initial.post.createdAt,
      blocks,
      template: initial.template ?? null,
      pillText,
      instagramUrl: metaRef.current.instagramUrl || null,
      youtubeUrl: metaRef.current.youtubeUrl || null,
    };
  }

  function openPreview() {
    if (previewSnapshot) return; // double-open guard
    // A stale snapshot-less sentinel would block the push below —
    // clear it first (parity pass, 2026-12-01).
    if (window.location.hash === "#preview") {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    }
    pendingSnapshotRef.current = buildPreviewSnapshot();
    window.history.pushState(null, "", "#preview");
    previewPushedRef.current = true;
    syncPreviewFromHash();
    // Dismiss the keyboard; do NOT refocus on close.
    editor?.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  function closePreview() {
    if (previewPushedRef.current) {
      window.history.back();
    } else {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
      syncPreviewFromHash();
    }
  }

  // ------------------------------------------------------------------
  // Conflict + restore resolution
  // ------------------------------------------------------------------

  function keepMine() {
    if (!conflict) return;
    revisionRef.current = conflict.currentRevision;
    resolveNextRef.current = true;
    conflictRef.current = false;
    setConflict(null);
    setSaveState("saving");
    void doSave();
  }

  async function useComputerVersion() {
    // Keep the losing phone version for 30 days, just in case.
    writeDraft(`post-draft:${postId}:conflict:${Date.now()}`, {
      title: titleRef.current,
      doc: editable && editor ? (editor.getJSON() as TipTapDoc) : null,
      featuredPath: featuredRef.current,
      baseRevision: revisionRef.current,
      updatedAt: Date.now(),
      blocks: blocksRef.current,
      removedBlocks:
        pendingRemovalsRef.current.size > 0
          ? [...pendingRemovalsRef.current.values()]
          : null,
      excerpt: metaRef.current.excerpt,
      instagramUrl: metaRef.current.instagramUrl,
      youtubeUrl: metaRef.current.youtubeUrl,
      tags: metaRef.current.tags,
    } satisfies LocalDraft);
    try {
      const res = await fetch(`/api/m/posts/${postId}`);
      const data = (await res.json().catch(() => null)) as MobilePostDetail | null;
      if (res.ok && data) {
        revisionRef.current = data.post.revision;
        setTitle(data.post.title);
        setFeaturedPath(data.featuredPath);
        setStatus(data.post.status);
        setScheduledAt(data.post.scheduledAt);
        const serverMeta: PostDetailsValues = {
          excerpt: data.post.excerpt ?? "",
          instagramUrl: data.post.instagramUrl ?? "",
          youtubeUrl: data.post.youtubeUrl ?? "",
          tags: data.post.tags ?? [],
        };
        serverMetaRef.current = serverMeta;
        setExcerpt(serverMeta.excerpt);
        setInstagramUrl(serverMeta.instagramUrl);
        setYoutubeUrl(serverMeta.youtubeUrl);
        setTags(serverMeta.tags);
        if (editable && data.doc && editor) {
          editor.commands.setContent(data.doc as any);
          serverDocHashRef.current = JSON.stringify(data.doc);
        }
        adoptServerBlocks(data.post.content);
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
        lastHashRef.current = JSON.stringify(currentPayload());
        clearDraft(draftKey);
        conflictRef.current = false;
        setConflict(null);
        setSaveState("saved");
      }
    } catch {
      setError("Couldn't load the latest version. Check your connection.");
    }
  }

  function restoreLocal() {
    if (!restorePrompt) return;
    setTitle(restorePrompt.title);
    setFeaturedPath(restorePrompt.featuredPath);
    if (restorePrompt.excerpt !== undefined) setExcerpt(restorePrompt.excerpt);
    if (restorePrompt.instagramUrl !== undefined)
      setInstagramUrl(restorePrompt.instagramUrl);
    if (restorePrompt.youtubeUrl !== undefined)
      setYoutubeUrl(restorePrompt.youtubeUrl);
    if (restorePrompt.tags !== undefined) setTags(restorePrompt.tags);
    if (editable && restorePrompt.doc && editor) {
      editor.commands.setContent(restorePrompt.doc as any);
    }
    if (restorePrompt.blocks) {
      setBlocks(restorePrompt.blocks);
      rebuildDirtyBlocks(restorePrompt.blocks);
    }
    if (restorePrompt.removedBlocks) {
      for (const e of restorePrompt.removedBlocks) {
        if (typeof e.block.id === "string") {
          stageRemoval(pendingRemovalsRef.current, e.block.id, e);
        }
      }
      setRemovedThisSession((prev) => [
        ...prev,
        ...restorePrompt.removedBlocks!.filter(
          (e) => !isBlockDataEmpty(e.block)
        ),
      ]);
    }
    resolveNextRef.current = true;
    setRestorePrompt(null);
    markDirty();
  }

  function discardLocal() {
    clearDraft(draftKey);
    setRestorePrompt(null);
  }

  // ------------------------------------------------------------------
  // Publish / unpublish / delete / restore
  // ------------------------------------------------------------------

  async function postAction(
    path: string,
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; data: any }> {
    const res = await fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  }

  async function publish() {
    setPublishOpen(false);
    setBusyAction(true);
    setError(null);
    try {
      // Flush pending edits first so Publish acts on the latest
      // text. Publish must never run on a stale revision: when
      // the flush fails for any reason (conflict banner already
      // up, or a save error doSave surfaced), stop here instead
      // of publishing old text or tripping a spurious 409 (R14).
      if (statusRef.current !== "published") {
        const saved = await flushSaves();
        if (!saved) {
          if (!conflictRef.current) {
            setError(
              (prev) =>
                prev ??
                "Your latest changes couldn't be saved, so the post wasn't published. Check your connection and try again."
            );
          }
          return;
        }
      }
      const { ok, status: code, data } = await postAction(
        `/api/m/posts/${postId}/publish`,
        { expectedRevision: revisionRef.current }
      );
      if (ok && data?.revision) {
        revisionRef.current = data.revision;
        setStatus("published");
        setScheduledAt(null);
        setSaveState("saved");
        return;
      }
      if (code === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return;
      }
      setError(data?.error?.message ?? "That post could not be published.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function unpublish() {
    setBusyAction(true);
    setError(null);
    try {
      const { ok, status: code, data } = await postAction(
        `/api/m/posts/${postId}/unpublish`,
        { expectedRevision: revisionRef.current }
      );
      if (ok && data?.revision) {
        revisionRef.current = data.revision;
        setStatus("draft");
        setSaveState("saved");
        return;
      }
      if (code === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return;
      }
      setError(data?.error?.message ?? "That post could not be unpublished.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  function openSchedule() {
    // Default: tomorrow at 9:00 Toronto time; an existing schedule
    // opens at its current value.
    const fallback = `${isoToZonedInputValue(
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    ).slice(0, 10)}T09:00`;
    setScheduleValue(
      scheduledAt ? isoToZonedInputValue(scheduledAt) : fallback
    );
    setScheduleOpen(true);
  }

  async function schedule() {
    const iso = zonedInputValueToIso(scheduleValue);
    if (!iso) {
      setError("Pick a date and time first.");
      return;
    }
    setScheduleOpen(false);
    setBusyAction(true);
    setError(null);
    try {
      // Flush pending edits first so the schedule acts on the
      // latest text (same as Publish).
      if (statusRef.current !== "published") {
        const saved = await doSave();
        if (!saved && conflictRef.current) return;
      }
      const { ok, status: code, data } = await postAction(
        `/api/m/posts/${postId}/schedule`,
        { expectedRevision: revisionRef.current, scheduledAt: iso }
      );
      if (ok && data?.revision) {
        revisionRef.current = data.revision;
        setStatus("scheduled");
        setScheduledAt(
          typeof data.scheduledAt === "string" ? data.scheduledAt : iso
        );
        setSaveState("saved");
        return;
      }
      if (code === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return;
      }
      setError(data?.error?.message ?? "That post could not be scheduled.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function unschedule() {
    setBusyAction(true);
    setError(null);
    try {
      const { ok, status: code, data } = await postAction(
        `/api/m/posts/${postId}/unschedule`,
        { expectedRevision: revisionRef.current }
      );
      if (ok && data?.revision) {
        revisionRef.current = data.revision;
        setStatus("draft");
        setScheduledAt(null);
        setSaveState("saved");
        return;
      }
      if (code === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return;
      }
      setError(data?.error?.message ?? "That schedule could not be cancelled.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveAsTemplate() {
    const name = templateName.trim();
    if (!name || busyAction) return;
    setBusyAction(true);
    setTemplateError(null);
    try {
      // Flush pending edits first so the template snapshots the
      // latest arrangement (same as Publish).
      if (editable) {
        const saved = await doSave();
        if (!saved && conflictRef.current) {
          setTemplateError("This post changed on another device — resolve that first.");
          return;
        }
      }
      const res = await fetch(`/api/m/posts/${postId}/save-as-template`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": templateKey,
        },
        body: JSON.stringify({
          name,
          expectedRevision: revisionRef.current,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.template?.name) {
        if (typeof data.revision === "number") {
          revisionRef.current = data.revision;
        }
        setTemplateOpen(false);
        setTemplateName("");
        setTemplateKey(crypto.randomUUID());
        setTemplateSaved(data.template.name);
        return;
      }
      if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        setTemplateOpen(false);
        return;
      }
      setTemplateError(data?.error?.message ?? "That template could not be saved.");
    } catch {
      setTemplateError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function deletePost() {
    setDeleteOpen(false);
    setBusyAction(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/posts/${postId}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ expectedRevision: revisionRef.current }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.deleted) {
        revisionRef.current = data.revision;
        clearDraft(draftKey);
        setDeleted(true);
        return;
      }
      if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return;
      }
      setError(data?.error?.message ?? "That post could not be deleted.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function undoDelete() {
    setBusyAction(true);
    try {
      const { ok, data } = await postAction(`/api/m/posts/${postId}/restore`, {});
      if (ok && data?.restored) {
        revisionRef.current = data.revision;
        setDeleted(false);
        setSaveState("saved");
      }
    } catch {
      setError("Couldn't undo. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  // ------------------------------------------------------------------
  // Link + image insertion
  // ------------------------------------------------------------------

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

  // Remove a locked section (2026-11-30). On drafts: flushes
  // pending edits first so the revision is current; the server
  // validates the id and echoes the removed block + index for
  // the undo toast. The removed block also stays in a session
  // "Put back" list until the editor closes (blocks-editable
  // plan).
  //
  // On a PUBLISHED post the removal is staged instead (pass1-r1
  // R14): published posts save explicitly, so flushing here
  // pushed half-typed text live along with the removal. The
  // block leaves the local list now and its id rides the next
  // "Save changes" as removeBlockIds; undo before that save is
  // a pure local un-stage (putBackSection).
  async function removeSectionById(id: string, label: string) {
    if (busyAction) return;
    if (statusRef.current === "published") {
      const list = blocksRef.current;
      const index = list ? list.findIndex((b) => b.id === id) : -1;
      if (!list || index < 0) return;
      const block = list[index];
      // A pending sheet commit for this block is moot once removed.
      dirtyBlocksRef.current.delete(id);
      stageRemoval(pendingRemovalsRef.current, id, { block, index, label });
      setBlocks(list.filter((b) => b.id !== id));
      // A new structural op replaces the move-undo slot.
      setMoveToast(null);
      if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
      // Still-empty sections never enrol in "Put back" — there
      // is nothing to lose (add-section plan). The undo toast
      // still shows as confirmation.
      if (!isBlockDataEmpty(block)) {
        setRemovedThisSession((prev) => [...prev, { block, index, label }]);
      }
      if (removedToastTimer.current) clearTimeout(removedToastTimer.current);
      setRemovedToast({ block, index, label });
      removedToastTimer.current = setTimeout(() => setRemovedToast(null), 6000);
      // Published: markDirty only flags "Not saved yet" and
      // writes the local net — the Save changes button appears.
      markDirty();
      return;
    }
    setBusyAction(true);
    setError(null);
    try {
      // A pending sheet commit for this block is moot once removed.
      dirtyBlocksRef.current.delete(id);
      await doSave();
      if (conflictRef.current) {
        setError("This post changed somewhere else. Sort that out first, then remove sections.");
        return;
      }
      const res = await fetch(`/api/m/posts/${postId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedRevision: revisionRef.current,
          removeBlockIds: [id],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.revision) {
        revisionRef.current = data.revision;
        // A new structural op replaces the move-undo slot.
        setMoveToast(null);
        if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
        setBlocks((prev) =>
          prev ? prev.filter((b) => b.id !== id) : prev
        );
        serverBlockHashesRef.current.delete(id);
        const removed = Array.isArray(data.removedBlocks)
          ? data.removedBlocks[0]
          : null;
        if (removed?.block) {
          const entry = {
            block: removed.block as BlockData,
            index: typeof removed.index === "number" ? removed.index : 0,
            label,
          };
          // Still-empty sections never enrol in "Put back" — there
          // is nothing to lose (add-section plan). The undo toast
          // still shows as confirmation.
          if (!isBlockDataEmpty(entry.block)) {
            setRemovedThisSession((prev) => [...prev, entry]);
          }
          if (removedToastTimer.current) clearTimeout(removedToastTimer.current);
          setRemovedToast(entry);
          removedToastTimer.current = setTimeout(() => setRemovedToast(null), 6000);
        }
      } else if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
      } else {
        setError(data?.error?.message ?? "Couldn't remove that section. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function putBackSection(entry: {
    block: BlockData;
    index: number;
    label: string;
  }) {
    // A removal staged on a published post hasn't reached the
    // server yet — putting it back is a local un-stage, no
    // request (R14). Once the explicit Save lands, the id is no
    // longer staged and this falls through to the server
    // restore below.
    if (
      typeof entry.block.id === "string" &&
      unstageRemoval(pendingRemovalsRef.current, entry.block.id)
    ) {
      setBlocks((prev) => {
        if (!prev) return prev;
        const next = [...prev];
        next.splice(Math.min(entry.index, next.length), 0, entry.block);
        return next;
      });
      setRemovedThisSession((prev) =>
        prev.filter((e) => e.block.id !== entry.block.id)
      );
      if (removedToast?.block.id === entry.block.id) {
        setRemovedToast(null);
        if (removedToastTimer.current) clearTimeout(removedToastTimer.current);
      }
      // Back to "Saved" when nothing else is pending; otherwise
      // stay dirty (and refresh the local net without the
      // removal).
      if (JSON.stringify(currentPayload()) === lastHashRef.current) {
        setSaveState("saved");
        clearDraft(draftKey);
      } else {
        markDirty();
      }
      return;
    }
    setBusyAction(true);
    try {
      const res = await fetch(`/api/m/posts/${postId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedRevision: revisionRef.current,
          restoreBlocks: [{ block: entry.block, index: entry.index }],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.revision) {
        revisionRef.current = data.revision;
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
        // The server stores the normalized form of a restored
        // block (pass1-itinerary R4) and echoes it back — adopt
        // it so local state and block hashes match the server.
        const serverBlock = (
          Array.isArray(data.restoredBlocks)
            ? (data.restoredBlocks.find(
                (r: { block?: BlockData }) => r?.block?.id === entry.block.id
              )?.block as BlockData | undefined)
            : undefined
        ) ?? entry.block;
        setBlocks((prev) => {
          if (!prev) return prev;
          const next = [...prev];
          next.splice(Math.min(entry.index, next.length), 0, serverBlock);
          return next;
        });
        if (typeof serverBlock.id === "string") {
          serverBlockHashesRef.current.set(
            serverBlock.id,
            hashBlockData(serverBlock.data)
          );
        }
        setRemovedThisSession((prev) =>
          prev.filter((e) => e.block.id !== entry.block.id)
        );
        if (removedToast?.block.id === entry.block.id) {
          setRemovedToast(null);
          if (removedToastTimer.current) clearTimeout(removedToastTimer.current);
        }
      } else if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
      } else {
        setError(data?.error?.message ?? "Couldn't put that section back. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusyAction(false);
    }
  }

  async function undoRemoveSection() {
    if (!removedToast) return;
    await putBackSection(removedToast);
  }

  // Add a section (add-section plan, 2026-12-01). Flush pending
  // edits first so the revision is current, then one immediate
  // PATCH with a client-generated id (the server generates the
  // empty block). On success the new section's sheet opens right
  // away; backing out leaves an empty row with Remove. No undo
  // toast — the sheet opening IS the feedback.
  async function addSection(type: string) {
    if (busyAction || addingType) return;
    setAddingType(type);
    setError(null);
    try {
      await doSave();
      if (conflictRef.current) {
        setError("This post changed somewhere else. Sort that out first, then add sections.");
        return;
      }
      const id = crypto.randomUUID();
      const res = await fetch(`/api/m/posts/${postId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedRevision: revisionRef.current,
          addBlocks: [{ id, type }],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.revision) {
        revisionRef.current = data.revision;
        // A new structural op replaces the move-undo slot.
        setMoveToast(null);
        if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
        const added = Array.isArray(data.addedBlocks)
          ? data.addedBlocks[0]
          : null;
        if (added?.block) {
          const block = added.block as BlockData;
          setBlocks((prev) =>
            prev && !prev.some((b) => b.id === block.id)
              ? [...prev, block]
              : prev
          );
          if (typeof added.hash === "string") {
            serverBlockHashesRef.current.set(block.id, added.hash);
          }
          setAddSheetOpen(false);
          setSheetBlockId(block.id);
        }
      } else if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
      } else {
        setError(data?.error?.message ?? "Couldn't add that section. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setAddingType(null);
    }
  }

  // Add a text section (multi-body plan). Unlike the other types,
  // the sheet opens SYNCHRONOUSLY on tap with a client-generated
  // id (mobile Chrome only raises the keyboard for focus inside
  // the tap's activation window); the add request runs in
  // parallel and the first patch queues behind its ack via the
  // normal save engine. The server hash is pre-seeded with the
  // registry default's hash so a Done before the ack still
  // carries the right baseHash.
  //
  // On failure the sheet STAYS OPEN with the typed text intact
  // (pass1-itinerary R9): the placeholder remains in the local
  // list, the error shows in the sheet, and Try again (or Done)
  // re-runs the add with the same id — the server treats a
  // same-id re-add as a no-op success, so retrying after an
  // ambiguous failure is safe. Rolling back and closing used
  // to strand the text in a localStorage stash nothing ever
  // read again. Discarding the sheet drops the placeholder
  // (and the stash) for real.
  async function attemptAddBody(id: string): Promise<AddBodyResult> {
    try {
      await doSave();
      if (conflictRef.current) {
        const message =
          "This post changed somewhere else. Sort that out first, then add sections.";
        return { ok: false, error: message, editorError: message };
      }
      const res = await fetch(`/api/m/posts/${postId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedRevision: revisionRef.current,
          addBlocks: [{ id, type: "body" }],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.revision) {
        revisionRef.current = data.revision;
        setMoveToast(null);
        if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
        const added = Array.isArray(data.addedBlocks)
          ? data.addedBlocks[0]
          : null;
        if (added?.block && typeof added.hash === "string") {
          // The placeholder is already in the local list with
          // the same id + registry default; only the server
          // hash needs adopting. If she discarded the sheet
          // while the add was in flight the placeholder is
          // gone — leave it gone (no resurrection).
          serverBlockHashesRef.current.set(id, added.hash);
        }
        return { ok: true };
      }
      if (res.status === 409 && data?.error?.code === "stale_edit") {
        conflictRef.current = true;
        setConflict({
          currentRevision: Number(data.error.fields?.currentRevision ?? 0),
        });
        setSaveState("review");
        return {
          ok: false,
          error:
            "This post changed somewhere else. Sort that out first, then add sections.",
        };
      }
      const message =
        data?.error?.message ?? "Couldn't add that section. Try again.";
      return { ok: false, error: message, editorError: message };
    } catch {
      const message =
        "Couldn't reach the server. Check your connection and try again.";
      return { ok: false, error: message, editorError: message };
    }
  }

  function noteAddFailure(id: string, result: AddBodyResult) {
    if (result.ok) return;
    // She discarded the sheet while the add was in flight —
    // the placeholder is already dropped; don't resurrect
    // retry state or an error for a section she abandoned.
    const stillHere =
      (blocksRef.current?.some((b) => b.id === id) ?? false) ||
      sheetBlockIdRef.current === id;
    if (!stillHere) return;
    setPendingAdd({ id, error: result.error });
    if (result.editorError) setError(result.editorError);
  }

  async function addBodySection() {
    if (busyAction || addingType) return;
    const id = crypto.randomUUID();
    const placeholder: BlockData = {
      id,
      type: "body",
      data: { tiptapJson: "" },
    };
    serverBlockHashesRef.current.set(id, hashBlockData(placeholder.data));
    setBlocks((prev) => (prev ? [...prev, placeholder] : prev));
    setAddSheetOpen(false);
    setSheetBlockId(id);
    setAddingType("body");
    setError(null);
    try {
      const result = await attemptAddBody(id);
      if (!result.ok) noteAddFailure(id, result);
    } finally {
      setAddingType(null);
    }
  }

  // Re-run a failed add with the same id (R9). Concurrent calls
  // (Try again + Done) share one in-flight attempt.
  async function retryPendingAdd(): Promise<boolean> {
    const pending = pendingAddRef.current;
    if (!pending) return true;
    if (addRetryPromiseRef.current) return addRetryPromiseRef.current;
    const attempt = (async () => {
      setRetryingAdd(true);
      try {
        const result = await attemptAddBody(pending.id);
        if (result.ok) {
          setPendingAdd((cur) => (cur?.id === pending.id ? null : cur));
          setError(null);
          // A Done that raced ahead of the failed add left a
          // dirty entry for this block — now that it exists
          // server-side, let the save engine carry it.
          if (dirtyBlocksRef.current.has(pending.id)) markDirty();
          return true;
        }
        noteAddFailure(pending.id, result);
        return false;
      } finally {
        setRetryingAdd(false);
        addRetryPromiseRef.current = null;
      }
    })();
    addRetryPromiseRef.current = attempt;
    return attempt;
  }

  // Drop a never-added placeholder for real (sheet discarded or
  // removed while its add is still pending, R9). The sheet has
  // already cleared its stash; nothing reaches the server.
  function dropPendingAdd(id: string) {
    setBlocks((prev) => (prev ? prev.filter((b) => b.id !== id) : prev));
    serverBlockHashesRef.current.delete(id);
    dirtyBlocksRef.current.delete(id);
    setPendingAdd((cur) => (cur?.id === id ? null : cur));
  }

  // ------------------------------------------------------------------
  // Reorder (add-section plan, Slice 2)
  //
  // Chevron taps apply optimistically to the local blocks and
  // serialize through one queue. Each request adopts the returned
  // revision, so the phone never 409s itself. On 409 the queue
  // drops, the section list reloads from the server, and the
  // conflict banner shows — move recovery refreshes the list +
  // revision ONLY and never touches the TipTap draft.
  // ------------------------------------------------------------------

  async function waitForSaveIdle(): Promise<void> {
    for (let i = 0; i < 30 && inFlightRef.current; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  function rollbackMoves() {
    if (moveSnapshotRef.current) {
      setBlocks(moveSnapshotRef.current);
      moveSnapshotRef.current = null;
    }
    setMoveToast(null);
    if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
  }

  async function reloadBlocksFromServer() {
    try {
      const res = await fetch(`/api/m/posts/${postId}`);
      const data = (await res.json().catch(() => null)) as MobilePostDetail | null;
      if (res.ok && data) {
        adoptServerBlocks(data.post.content);
        if (Array.isArray(data.lockedSections)) {
          setLockedSections(data.lockedSections);
        }
      } else {
        rollbackMoves();
      }
    } catch {
      rollbackMoves();
    }
    moveSnapshotRef.current = null;
    setMoveToast(null);
    if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
  }

  async function processMoveQueue() {
    if (moveInFlightRef.current) return;
    moveInFlightRef.current = true;
    try {
      await waitForSaveIdle();
      await doSave();
      if (conflictRef.current) {
        moveQueueRef.current = [];
        rollbackMoves();
        return;
      }
      while (moveQueueRef.current.length > 0) {
        const move = moveQueueRef.current[0];
        const res = await fetch(`/api/m/posts/${postId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedRevision: revisionRef.current,
            moveBlock: move,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.revision) {
          revisionRef.current = data.revision;
          if (Array.isArray(data.lockedSections)) {
            setLockedSections(data.lockedSections);
          }
          moveQueueRef.current.shift();
          continue;
        }
        moveQueueRef.current = [];
        if (res.status === 409 && data?.error?.code === "stale_edit") {
          conflictRef.current = true;
          setConflict({
            currentRevision: Number(data.error.fields?.currentRevision ?? 0),
          });
          setSaveState("review");
          await reloadBlocksFromServer();
        } else {
          rollbackMoves();
          setError(data?.error?.message ?? "Couldn't move that section. Try again.");
        }
        return;
      }
      moveSnapshotRef.current = null;
    } catch {
      moveQueueRef.current = [];
      rollbackMoves();
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      moveInFlightRef.current = false;
    }
  }

  function enqueueMove(id: string, direction: "up" | "down", label: string) {
    if (conflictRef.current || busyAction) return;
    const list = blocksRef.current;
    if (!list) return;
    const move = computeMove(list, id, direction);
    if (!move) return;
    if (moveQueueRef.current.length === 0 && !moveInFlightRef.current) {
      moveSnapshotRef.current = list;
    }
    setBlocks(applyLocalMove(list, id, move.afterId));
    // Single undo slot: the inverse of the latest move.
    if (move.inverseAfterId) {
      if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
      setMoveToast({ label, id, afterId: move.inverseAfterId });
      moveToastTimer.current = setTimeout(() => setMoveToast(null), 6000);
    } else {
      setMoveToast(null);
      if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
    }
    moveQueueRef.current.push({ id, afterId: move.afterId });
    void processMoveQueue();
  }

  function undoMove() {
    if (!moveToast) return;
    const { id, afterId } = moveToast;
    setMoveToast(null);
    if (moveToastTimer.current) clearTimeout(moveToastTimer.current);
    const list = blocksRef.current;
    if (!list || conflictRef.current) return;
    if (moveQueueRef.current.length === 0 && !moveInFlightRef.current) {
      moveSnapshotRef.current = list;
    }
    setBlocks(applyLocalMove(list, id, afterId));
    moveQueueRef.current.push({ id, afterId });
    void processMoveQueue();
  }

  // Sheet Done: commit locally, mark the block dirty, and let the
  // normal save engine carry it (autosave for drafts, explicit
  // Save for published).
  function handleSheetDone(blockId: string, data: Record<string, unknown>) {
    setSheetBlockId(null);
    const current = blocksRef.current;
    if (!current) return;
    const next = current.map((b) =>
      b.id === blockId ? ({ ...b, data } as unknown as BlockData) : b
    );
    setBlocks(next);
    const h = hashBlockData(data);
    const serverHash = serverBlockHashesRef.current.get(blockId);
    if (serverHash && serverHash === h) {
      dirtyBlocksRef.current.delete(blockId);
    } else {
      const existing = dirtyBlocksRef.current.get(blockId);
      dirtyBlocksRef.current.set(blockId, {
        data,
        baseHash: existing?.baseHash ?? serverHash ?? h,
        hash: h,
      });
    }
    markDirty();
  }

  async function uploadAndInsert(file: File) {
    setBusyAction(true);
    setError(null);
    setFailedUpload(null);
    try {
      const prepared = await downscaleImageFile(file);
      const form = new FormData();
      form.append("file", prepared);
      form.append("kind", "segment:other");
      // Resume-aware retries: if the phone sleeps mid-upload, the
      // retry fires when she wakes it. Same key on every attempt.
      const res = await fetchWithUploadRetry("/api/m/itinerary-photos", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.path) {
        setError(data?.error?.message ?? "That photo could not be saved.");
        setFailedUpload(file);
        return;
      }
      insertImage(data.path as string, null);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setFailedUpload(file);
    } finally {
      setBusyAction(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------

  if (deleted) {
    return (
      <div className="text-center py-12">
        <p className="text-ui-text mb-4">“{title}” was deleted.</p>
        <div className="flex gap-3 justify-center">
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void undoDelete()}
            className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-3 disabled:opacity-50"
          >
            Undo
          </button>
          <Link
            href="/m/posts"
            className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-3 text-ui-text"
          >
            Back to posts
          </Link>
        </div>
        {error && <p className="text-ui-danger text-ui-secondary mt-4">{error}</p>}
      </div>
    );
  }

  const isPublished = status === "published";
  const isScheduled = status === "scheduled";
  const toolbarBottom = kbOffset > 0 ? kbOffset : 64;

  // Sections list (blocks-editable plan): derived from the local
  // blocks when we have them so previews/empty markers track
  // unsaved sheet edits; falls back to the server list for
  // non-block shapes.
  const sections = (() => {
    if (blocks) {
      const titleIndex = blocks.findIndex((b) => b.type === "title");
      const heroIndex = blocks.findIndex((b) => b.type === "hero");
      const bodyIndex = blocks.findIndex((b) => b.type === "body");
      // Per-body roles (multi-body plan): sheet-editable bodies
      // open the body sheet; locked ones show the computer note.
      const bodyRoles = new Map(
        classifyBodyRoles(blocks).map((r) => [r.id, r.role])
      );
      return blocks
        .map((block, i) => ({ block, i }))
        .filter(
          ({ i }) => i !== bodyIndex && i !== titleIndex && i !== heroIndex
        )
        .map(({ block }) => ({
          id: typeof block.id === "string" ? block.id : "",
          type: block.type,
          label:
            block.type === "body"
              ? "Writing section"
              : (getBlockDefinition(block.type)?.label ?? block.type),
          empty: isBlockDataEmpty(block),
          removable: typeof block.id === "string",
          editable:
            typeof block.id === "string" &&
            (isEditablePhoneBlockType(block.type) ||
              bodyRoles.get(block.id) === "sheet"),
          preview: blockPreview(block),
          block,
        }));
    }
    return lockedSections.map((s) => ({
      ...s,
      preview: "",
      block: null as BlockData | null,
    }));
  })();
  const emptyLocked = sections.filter((s) => s.empty);
  const joinNames = (names: string[]): string =>
    names.length <= 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const lockedRowText =
    sections.length === 0
      ? null
      : `Also in this post: ${joinNames(sections.map((s) => s.label))}${
          emptyLocked.length > 0 ? ` · ${emptyLocked.length} empty` : ""
        }. Tap to manage.`;
  const publishNudge =
    emptyLocked.length > 0
      ? `${joinNames(emptyLocked.map((s) => s.label))} ${emptyLocked.length === 1 ? "is" : "are"} empty and won't show.`
      : null;
  const sheetBlock = sheetBlockId
    ? (blocks?.find((b) => b.id === sheetBlockId) ?? null)
    : null;

  return (
    <>
    <div
      ref={editorRootRef}
      aria-hidden={previewOpen || undefined}
      className="pb-24"
    >
      <div className="flex items-center justify-between mb-3">
        <BackLink href="/m/posts">Posts</BackLink>
        <span
          className={`text-ui-caption font-medium rounded-full px-3 py-1 ${
            saveState === "review"
              ? "bg-amber-100 text-amber-800"
              : saveState === "phone"
                ? "bg-ui-warning-bg text-ui-warning"
                : "bg-black/[0.05] text-ui-muted"
          }`}
          role="status"
        >
          {PILL[saveState]}
        </span>
        <button
          type="button"
          onClick={openPreview}
          className="font-sans text-ui-secondary text-[var(--color-primary-text)] hover:underline min-h-11 flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Preview
        </button>
      </div>

      {error && (
        <div className="bg-ui-danger-bg border border-ui-danger/20 text-ui-danger rounded-ui p-3 mb-3 text-ui-secondary">
          <p>{error}</p>
          {failedUpload && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void uploadAndInsert(failedUpload)}
              className="mt-2 rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2 disabled:opacity-50"
            >
              Try the photo again
            </button>
          )}
        </div>
      )}

      {restorePrompt && (
        <div className="bg-ui-warning-bg border border-ui-warning/30 rounded-ui p-3 mb-3 text-ui-secondary text-ui-warning">
          <p className="mb-2">Unsaved changes from this phone — restore them?</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={restoreLocal}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2"
            >
              Restore
            </button>
            <button
              type="button"
              onClick={discardLocal}
              className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2 text-ui-text"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {conflict && (
        <div className="bg-ui-warning-bg border border-ui-warning/30 rounded-ui p-3 mb-3 text-ui-secondary text-ui-warning">
          <p className="mb-2">This post was updated on another device.</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={keepMine}
              className="rounded-ui bg-primary text-[var(--color-on-primary)] font-medium px-4 py-2"
            >
              Keep my phone version
            </button>
            <button
              type="button"
              onClick={() => void useComputerVersion()}
              className="rounded-ui border border-ui-border-strong bg-surface font-medium px-4 py-2 text-ui-text"
            >
              Use the computer version
            </button>
          </div>
        </div>
      )}

      {isScheduled && (
        <div className="mb-3 rounded-ui border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="font-sans text-ui-secondary font-medium text-amber-900">
            Scheduled for {fmtZonedDateTime(scheduledAt)}
          </p>
          <p className="font-sans text-ui-caption text-amber-800 mt-1">
            It goes live on its own at that time. You can still edit it.
          </p>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={openSchedule}
              className="min-h-11 rounded-ui border border-amber-300 bg-white px-3 py-2 font-sans text-ui-secondary font-medium text-amber-900 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              Change time
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void unschedule()}
              className="min-h-11 rounded-ui border border-amber-300 bg-white px-3 py-2 font-sans text-ui-secondary font-medium text-amber-900 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              Cancel schedule
            </button>
          </div>
        </div>
      )}

      <input
        type="text"
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          markDirty();
        }}
        placeholder="Post title"
        maxLength={200}
        aria-label="Post title"
        className="h-[52px] w-full rounded-ui border border-ui-border-input bg-surface px-4 font-sans text-ui-row font-semibold text-ui-text placeholder:text-ui-subtle mb-3 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
      />

      <div className="mb-3">
        <PhotoField
          value={featuredPath}
          onChange={(path) => {
            setFeaturedPath(path);
            markDirty();
          }}
          uploadUrl="/api/m/itinerary-photos"
          uploadHeaders={{ "Idempotency-Key": crypto.randomUUID() }}
          uploadKind="segment:other"
          libraryUrl="/api/m/media"
          pickerVariant="mobile"
          label="Cover photo"
        />
      </div>

      {/* Post details (parity slice B): summary, links, tags. */}
      <button
        type="button"
        onClick={() => setDetailsOpen(true)}
        className="mb-3 w-full text-left bg-surface border border-ui-border rounded-ui shadow-card px-3 py-2 min-h-11 font-sans text-ui-secondary text-ui-muted flex items-center gap-3 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <Icon icon={ListChecks} size={18} className="text-ui-subtle shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="font-medium text-ui-text">Post details</span>
          <span className="block text-ui-caption text-ui-subtle truncate">
            {(() => {
              const parts: string[] = [];
              if (excerpt.trim()) parts.push("Summary set");
              if (instagramUrl.trim()) parts.push("Instagram linked");
              if (youtubeUrl.trim()) parts.push("YouTube linked");
              if (tags.length > 0)
                parts.push(`${tags.length} tag${tags.length === 1 ? "" : "s"}`);
              return parts.length > 0
                ? parts.join(" · ")
                : "Add a summary, links or tags";
            })()}
          </span>
        </span>
        <Icon icon={ChevronRight} size={16} className="text-ui-subtle shrink-0" />
      </button>

      {/* Earlier versions (parity slice I): saved snapshots + put-back. */}
      <Link
        href={`/m/posts/${postId}/versions`}
        className="mb-3 w-full text-left bg-surface border border-ui-border rounded-ui shadow-card px-3 py-2 min-h-11 font-sans text-ui-secondary text-ui-muted flex items-center gap-3 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <Icon icon={History} size={18} className="text-ui-subtle shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="font-medium text-ui-text">Earlier versions</span>
          <span className="block text-ui-caption text-ui-subtle truncate">
            Put back older words
          </span>
        </span>
        <Icon icon={ChevronRight} size={16} className="text-ui-subtle shrink-0" />
      </Link>

      {editable ? (
        <>
          <div className="bg-surface border border-ui-border rounded-ui shadow-card overflow-hidden">
            {editor ? (
              <EditorContent editor={editor} />
            ) : (
              <div className="h-[300px] bg-canvas animate-pulse" />
            )}
          </div>
          {blocks !== null && (
            <div className="mt-3 bg-surface border border-ui-border rounded-ui shadow-card">
              <button
                type="button"
                onClick={() => setLockedOpen((v) => !v)}
                aria-expanded={lockedOpen}
                className="w-full text-left px-3 py-2 min-h-11 font-sans text-ui-secondary text-ui-muted flex items-center justify-between gap-2 rounded-ui focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                <span>{lockedRowText ?? "Add a section"}</span>
                <Icon
                  icon={lockedOpen ? ChevronDown : ChevronRight}
                  size={16}
                  className="text-ui-subtle shrink-0"
                />
              </button>
              {lockedOpen && (
                <ul className="px-3 pb-2 space-y-1">
                  {sections.map((s) => {
                    const canUp =
                      blocks !== null && s.block && s.id
                        ? computeMove(blocks, s.id, "up") !== null
                        : false;
                    const canDown =
                      blocks !== null && s.block && s.id
                        ? computeMove(blocks, s.id, "down") !== null
                        : false;
                    const showChevrons = canUp || canDown;
                    return (
                    <li key={s.id || s.label}>
                      {s.block && s.removable ? (
                        <div className="flex items-center">
                        <button
                          type="button"
                          onClick={() => setSheetBlockId(s.id)}
                          className="flex-1 min-w-0 text-left font-sans text-ui-secondary text-ui-muted flex items-center gap-3 py-2 min-h-11 rounded-ui-sm transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                        >
                          <Icon
                            icon={BLOCK_ICONS[s.type] ?? AlignLeft}
                            size={18}
                            className="text-ui-subtle shrink-0"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="font-medium text-ui-text">
                              {s.label}
                            </span>
                            {s.empty && (
                              <span className="ml-2 inline-flex align-middle">
                                <Chip>Empty</Chip>
                              </span>
                            )}
                            {s.preview && (
                              <span className="block text-ui-caption text-ui-subtle truncate">
                                {s.preview}
                              </span>
                            )}
                          </span>
                          {!showChevrons && (
                            <Icon
                              icon={ChevronRight}
                              size={16}
                              className="text-ui-subtle shrink-0"
                            />
                          )}
                        </button>
                        {showChevrons && (
                          <span className="flex items-center shrink-0">
                            <button
                              type="button"
                              aria-label={`Move ${s.label} up`}
                              disabled={!canUp}
                              onClick={() => enqueueMove(s.id, "up", s.label)}
                              className="min-w-11 min-h-11 flex items-center justify-center rounded-ui-sm text-ui-subtle disabled:opacity-30 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                            >
                              <Icon icon={ChevronUp} size={18} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${s.label} down`}
                              disabled={!canDown}
                              onClick={() => enqueueMove(s.id, "down", s.label)}
                              className="min-w-11 min-h-11 flex items-center justify-center rounded-ui-sm text-ui-subtle disabled:opacity-30 transition duration-press active:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                            >
                              <Icon icon={ChevronDown} size={18} />
                            </button>
                          </span>
                        )}
                        </div>
                      ) : (
                        <div className="text-ui-secondary text-ui-muted flex items-center justify-between gap-2 py-2 min-h-11">
                          <span>
                            {s.label}
                            {s.empty && (
                              <span className="text-ui-caption text-ui-subtle"> · Empty</span>
                            )}
                          </span>
                          <span className="text-ui-caption text-ui-subtle shrink-0">
                            Fill in on the computer
                          </span>
                        </div>
                      )}
                    </li>
                    );
                  })}
                  {removedThisSession.map((entry) => (
                    <li
                      key={`putback-${entry.block.id}`}
                      className="text-ui-secondary text-ui-muted flex items-center justify-between gap-2 py-2 min-h-11"
                    >
                      <span>{entry.label} · removed</span>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void putBackSection(entry)}
                        className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] disabled:opacity-50 shrink-0 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Put back
                      </button>
                    </li>
                  ))}
                  <li>
                    <button
                      type="button"
                      disabled={busyAction || addingType !== null}
                      onClick={() => setAddSheetOpen(true)}
                      className="w-full text-left font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] flex items-center gap-3 py-2 min-h-11 rounded-ui-sm transition duration-press active:bg-black/[0.04] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      <Icon icon={Plus} size={18} className="shrink-0" />
                      <span>Add a section</span>
                    </button>
                  </li>
                </ul>
              )}
            </div>
          )}
        </>
      ) : (
        <div>
          <p className="text-ui-secondary text-ui-muted bg-black/[0.05] border border-ui-border rounded-ui p-3 mb-3">
            This post can&apos;t be edited on the phone. You can change
            the title and cover photo here — open it on the computer to
            edit the words.
          </p>
          <div className="bg-surface border border-ui-border rounded-ui shadow-card overflow-hidden">
            {readOnlyContent}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 mt-4">
        {isPublished && saveState === "dirty" && (
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void doSave()}
            className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Save changes
          </button>
        )}
        {!isPublished && (
          <button
            type="button"
            disabled={busyAction}
            onClick={() => setPublishOpen(true)}
            className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            {isScheduled ? "Publish now" : "Publish"}
          </button>
        )}
        {!isPublished && !isScheduled && (
          <button
            type="button"
            disabled={busyAction}
            onClick={openSchedule}
            className="w-full rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-text disabled:opacity-50 font-sans min-h-11 flex items-center justify-center gap-2 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <Icon icon={Clock} size={18} />
            Schedule for later
          </button>
        )}
        {isPublished && (
          <>
            <a
              href={`/blog/${initial.post.slug}`}
              target="_blank"
              rel="noreferrer"
              className="w-full text-center rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-text font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              View on site
            </a>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void unpublish()}
              className="w-full rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Unpublish
            </button>
          </>
        )}
        {templateSaved && (
          <p className="text-ui-secondary text-ui-success">
            Saved as the “{templateSaved}” template — new posts can start from it.
          </p>
        )}
        <button
          type="button"
          disabled={busyAction}
          onClick={() => {
            setTemplateError(null);
            setTemplateOpen(true);
          }}
          className="w-full rounded-ui border border-ui-border-strong bg-surface font-medium py-3 text-ui-text disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Save as template
        </button>
        <button
          type="button"
          disabled={busyAction}
          onClick={() => setDeleteOpen(true)}
          className="w-full rounded-ui border border-ui-danger/20 bg-surface font-medium py-3 text-ui-danger disabled:opacity-50 font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Delete post
        </button>
      </div>

      {/* Keyboard-docked toolbar (shared with the body sheet) */}
      {editable && editor && (
        <div
          className="fixed inset-x-0 z-50 bg-surface border-t border-ui-border"
          style={{ bottom: toolbarBottom }}
        >
          <div className="max-w-[640px] mx-auto">
            <EditorToolbar
              editor={editor}
              onLink={() => setLinkOpen(true)}
              onImage={() => setImageSheetOpen(true)}
            />
          </div>
        </div>
      )}

      {/* Link sheet */}
      {linkOpen && (
        <Sheet
          title="Add a link"
          ariaLabel="Add link"
          zClass="z-[60]"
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

      {/* Image insert sheet */}
      {imageSheetOpen && (
        <Sheet title="Add a photo" ariaLabel="Add photo" zClass="z-[60]">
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
              disabled={busyAction}
              onClick={() => fileInputRef.current?.click()}
              className={CTA_PRIMARY}
            >
              {busyAction ? "Uploading…" : "Upload a photo"}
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
      />

      {/* Add a section picker (add-section plan) */}
      {addSheetOpen && (
        <Sheet
          title="Add a section"
          ariaLabel="Add a section"
          zClass="z-[60]"
          footer={
            <button
              type="button"
              onClick={() => setAddSheetOpen(false)}
              className={CTA_SECONDARY}
            >
              Cancel
            </button>
          }
        >
            <ul className="space-y-1 mb-3">
              {/* Text section first (multi-body plan): the most-used
                  block. At the body cap the row stays in place,
                  disabled with "Limit reached" — nothing moves. */}
              {(() => {
                const bodyCount =
                  blocks?.filter((b) => b.type === "body").length ?? 0;
                const bodyCapped = bodyCount >= MAX_PHONE_BODY_BLOCKS;
                const bodyDef = getBlockDefinition("body");
                return (
                  <li key="body">
                    <button
                      type="button"
                      disabled={addingType !== null || bodyCapped}
                      onClick={() => void addBodySection()}
                      className="w-full text-left font-sans text-ui-secondary flex items-center gap-3 py-2 px-1 min-h-14 rounded-ui-sm transition duration-press active:bg-black/[0.04] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      <Icon
                        icon={AlignLeft}
                        size={20}
                        className="text-ui-subtle shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-ui-text">
                          Text section
                        </span>
                        <span className="block text-ui-caption text-ui-subtle">
                          {bodyCapped
                            ? "Limit reached"
                            : (bodyDef?.description ?? "")}
                        </span>
                      </span>
                      {addingType === "body" ? (
                        <span className="text-ui-secondary text-ui-subtle shrink-0" role="status">
                          Adding…
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })()}
              {EDITABLE_PHONE_BLOCK_TYPES.map((type) => {
                const def = getBlockDefinition(type);
                const capped =
                  (PHONE_SINGLETON_BLOCK_TYPES as readonly string[]).includes(type) &&
                  (blocks?.some((b) => b.type === type) ?? false);
                const existing = capped
                  ? blocks?.find((b) => b.type === type)
                  : undefined;
                return (
                  <li key={type}>
                    <button
                      type="button"
                      disabled={addingType !== null}
                      onClick={() => {
                        if (capped && existing && typeof existing.id === "string") {
                          setAddSheetOpen(false);
                          setSheetBlockId(existing.id);
                        } else {
                          void addSection(type);
                        }
                      }}
                      className="w-full text-left font-sans text-ui-secondary flex items-center gap-3 py-2 px-1 min-h-14 rounded-ui-sm transition duration-press active:bg-black/[0.04] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      <Icon
                        icon={BLOCK_ICONS[type] ?? AlignLeft}
                        size={20}
                        className="text-ui-subtle shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-ui-text">
                          {def?.label ?? type}
                        </span>
                        {capped ? (
                          <span className="block text-ui-caption text-ui-subtle">
                            already in this post
                          </span>
                        ) : (
                          <span className="block text-ui-caption text-ui-subtle">
                            {def?.description ?? ""}
                          </span>
                        )}
                      </span>
                      {capped ? (
                        <span className="text-ui-secondary font-medium text-[var(--color-primary-text)] shrink-0">
                          Open
                        </span>
                      ) : addingType === type ? (
                        <span className="text-ui-secondary text-ui-subtle shrink-0" role="status">
                          Adding…
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
          </ul>
        </Sheet>
      )}

      {/* Publish confirm */}
      {publishOpen && (
        <Sheet
          title={`Publish “${title}” to your site?`}
          ariaLabel="Publish post"
          zClass="z-[60]"
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void publish()}
                className={`${CTA_PRIMARY} flex-1`}
              >
                Publish
              </button>
              <button
                type="button"
                onClick={() => setPublishOpen(false)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Not yet
              </button>
            </div>
          }
        >
            <p className="text-ui-secondary text-ui-muted mb-4">
              Anyone visiting MyCalTravels will be able to read it.
            </p>
            {publishNudge && (
              <p className="text-ui-secondary text-ui-muted bg-canvas border border-ui-border rounded-ui px-3 py-2 mb-4">
                {publishNudge} Publish anyway?
              </p>
            )}
        </Sheet>
      )}

      {/* Save as template */}
      {templateOpen && (
        <Sheet
          title="Save as template"
          ariaLabel="Save as template"
          zClass="z-[60]"
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction || !templateName.trim()}
                onClick={() => void saveAsTemplate()}
                className={`${CTA_PRIMARY} flex-1`}
              >
                {busyAction ? "Saving…" : "Save template"}
              </button>
              <button
                type="button"
                onClick={() => setTemplateOpen(false)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Cancel
              </button>
            </div>
          }
        >
            <p className="text-ui-secondary text-ui-muted mb-4">
              Saves this post&apos;s layout so new posts can start from it.
            </p>
            {templateError && (
              <p className="text-ui-secondary text-ui-danger mb-3">{templateError}</p>
            )}
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Template name — e.g. Stories"
              maxLength={100}
              autoFocus
              aria-label="Template name"
              className={`${INPUT_CLASSES} mb-4`}
            />
        </Sheet>
      )}

      {/* Post details sheet (parity slice B) */}
      {detailsOpen && (
        <PostDetailsSheet
          initial={{ excerpt, instagramUrl, youtubeUrl, tags }}
          onDone={(values) => {
            setExcerpt(values.excerpt);
            setInstagramUrl(values.instagramUrl);
            setYoutubeUrl(values.youtubeUrl);
            setTags(values.tags);
            setDetailsOpen(false);
            markDirty();
          }}
          onClose={() => setDetailsOpen(false)}
        />
      )}

      {/* Schedule sheet (parity slice B) */}
      {scheduleOpen && (
        <Sheet
          title={isScheduled ? "Change schedule" : "Schedule this post"}
          ariaLabel={isScheduled ? "Change schedule" : "Schedule this post"}
          zClass="z-[60]"
          onClose={() => setScheduleOpen(false)}
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction || !scheduleValue}
                onClick={() => void schedule()}
                className={`${CTA_PRIMARY} flex-1`}
              >
                {isScheduled ? "Save new time" : "Schedule"}
              </button>
              <button
                type="button"
                onClick={() => setScheduleOpen(false)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Cancel
              </button>
            </div>
          }
        >
          <p className="text-ui-secondary text-ui-muted mb-4">
            It goes live on its own at this time (Toronto time). Until
            then it stays a draft you can keep editing.
          </p>
          <input
            type="datetime-local"
            value={scheduleValue}
            min={isoToZonedInputValue(new Date().toISOString())}
            onChange={(e) => setScheduleValue(e.target.value)}
            aria-label="Publish date and time"
            className={INPUT_CLASSES}
          />
        </Sheet>
      )}

      {/* Delete confirm */}
      {deleteOpen && (
        <Sheet
          title={`Delete “${title}”?`}
          ariaLabel="Delete post"
          zClass="z-[60]"
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void deletePost()}
                className={`${CTA_DANGER_SOLID} flex-1`}
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setDeleteOpen(false)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Keep it
              </button>
            </div>
          }
        >
            <p className="text-ui-secondary text-ui-muted mb-4">
              You can undo right after if you change your mind.
            </p>
        </Sheet>
      )}
    </div>
    {removedToast && (
      <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
        <div className="flex items-center gap-3 rounded-full bg-ui-text text-white text-ui-secondary px-4 py-2 shadow-raise">
          <span>{removedToast.label} removed</span>
          <button
            type="button"
            onClick={() => void undoRemoveSection()}
            className="font-semibold text-amber-300"
          >
            Undo
          </button>
        </div>
      </div>
    )}
    {moveToast && (
      <div className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4">
        <div className="flex items-center gap-3 rounded-full bg-ui-text text-white text-ui-secondary px-4 py-2 shadow-raise">
          <span>{moveToast.label} moved</span>
          <button
            type="button"
            onClick={undoMove}
            className="font-semibold text-amber-300"
          >
            Undo
          </button>
        </div>
      </div>
    )}
    {previewSnapshot && (
      <MobilePostPreviewOverlay
        snapshot={previewSnapshot}
        onClose={closePreview}
      />
    )}
    {sheetBlock && (
      <BlockEditSheet
        key={sheetBlock.id}
        block={sheetBlock}
        label={
          sheetBlock.type === "body"
            ? "Writing section"
            : (getBlockDefinition(sheetBlock.type)?.label ?? sheetBlock.type)
        }
        isPublished={isPublished}
        draftKey={blockDraftKey(postId, sheetBlock.id)}
        error={
          pendingAdd?.id === sheetBlock.id ? pendingAdd.error : null
        }
        retryBusy={retryingAdd}
        onRetry={
          pendingAdd?.id === sheetBlock.id
            ? () => void retryPendingAdd()
            : undefined
        }
        onBeforeDone={
          pendingAdd?.id === sheetBlock.id ? retryPendingAdd : undefined
        }
        onDone={(data) => handleSheetDone(sheetBlock.id, data)}
        onRemove={() => {
          const id = sheetBlock.id;
          const label =
            sheetBlock.type === "body"
              ? "Writing section"
              : (getBlockDefinition(sheetBlock.type)?.label ?? sheetBlock.type);
          setSheetBlockId(null);
          // Never added (R9): dropping the placeholder
          // locally IS the removal — nothing on the server.
          if (pendingAddRef.current?.id === id) {
            dropPendingAdd(id);
            return;
          }
          void removeSectionById(id, label);
        }}
        onClose={() => {
          // Discarding a never-added section drops its
          // placeholder too (R9) — no phantom row, and the
          // sheet already cleared its stash.
          if (pendingAddRef.current?.id === sheetBlock.id) {
            dropPendingAdd(sheetBlock.id);
          }
          setSheetBlockId(null);
        }}
      />
    )}
    </>
  );
}
