"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronDown, Eye, EyeOff, Folder, FolderPlus, Image as ImageIcon, ImagePlus, Pencil, Search, Tag, Trash2, X } from "lucide-react";
import {
  PHOTO_CATEGORIES,
  photoUrl,
  photoVariantPath,
  type PhotoCategory,
} from "@/lib/itinerary-photos-shared";
import type { LibraryPhotoItem, LibraryPhotoList } from "@/lib/media";
import type { MobileMediaDetail } from "@/lib/mobile-api/media";
import { mutationFetch } from "@/lib/client/pending-mutations";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, INPUT_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";
import { SkeletonGrid } from "@/components/ui/Skeleton";
import { PhotoTile } from "@/components/ui/PhotoTile";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";
import { useTwoPane } from "@/lib/client/use-two-pane";
import { IconButton } from "@/components/ui/IconButton";

/**
 * Photos (phone): every saved trip/post photo in one grid.
 * Tap a photo to label it, move it to a group, or hide it from
 * the pickers. Hiding never touches trips or posts already
 * using the photo — the file and references keep working.
 * Hidden photos stay recoverable from the Hidden view.
 */

const UNDO_MS = 8000; // house undo-toast timing
const INPUT = INPUT_CLASSES;

type View = "main" | "hidden";

interface SheetState {
  detail: MobileMediaDetail;
  labelDraft: string;
  labelError: string | null;
  /** Live reference count from GET /api/m/media/[id]; null = loading. */
  usageCount: number | null;
  /**
   * Just uploaded via "Add photo" (v1.2): group chips render
   * unset until she taps one, even though the stored default
   * group is already "other".
   */
  freshUpload: boolean;
}

async function patchPhoto(
  id: number,
  body: Record<string, unknown>
): Promise<
  | { ok: true; media: MobileMediaDetail }
  | { ok: false; message: string; fields?: Record<string, string> }
> {
  let res: Response;
  try {
    res = await mutationFetch(`/api/m/media/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "Couldn't save. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && data?.media) {
    return { ok: true, media: data.media as MobileMediaDetail };
  }
  const error = data?.error as
    | { message?: string; fields?: Record<string, string> }
    | undefined;
  return {
    ok: false,
    message: error?.message ?? "Couldn't save. Please try again.",
    fields: error?.fields,
  };
}

interface TagCount {
  tag: string;
  count: number;
}

/** Display-side slug preview (server stays the validator). */
function draftSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

function detailFromItem(item: LibraryPhotoItem, hidden: boolean): MobileMediaDetail {
  return {
    id: item.id,
    path: item.path,
    thumbPath: item.thumbPath,
    previewPath: photoVariantPath(item.path),
    alt: item.alt,
    label: item.label,
    category: item.category,
    hidden,
    uploadedAt: null,
    fileName: null,
    tags: item.tags ?? [],
    folderId: item.folderId ?? null,
    folderName: item.folderName ?? null,
  };
}

/** One folder as the phone sees it (flat, path-labelled). */
interface FolderEntry {
  id: number;
  name: string;
  parentId: number | null;
  pathLabel: string;
  count: number;
}

type FolderFilter = "all" | "unfiled" | number;

/** Folder mutation helper (create/rename/delete), /api/m style. */
async function folderMutation(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: Record<string, unknown>
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  let res: Response;
  try {
    res = await mutationFetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "Couldn't save. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && data) return { ok: true, data };
  const message =
    (data?.error as { message?: string } | undefined)?.message ??
    "Couldn't save. Please try again.";
  return { ok: false, message };
}

export default function PhotosScreen({ initial }: { initial: LibraryPhotoList }) {
  const { showToast } = useToast();
  const [view, setView] = useState<View>("main");
  const [items, setItems] = useState<LibraryPhotoItem[]>(initial.items);
  const [newPhotoId, setNewPhotoId] = useState<number | null>(null);
  const [categories, setCategories] = useState(initial.categories);
  const [nextCursor, setNextCursor] = useState<number | null>(initial.nextCursor);
  const [hiddenTotal, setHiddenTotal] = useState(initial.hiddenTotal);
  const [category, setCategory] = useState<PhotoCategory | "all">("all");
  // Folder filing (parity fix slice F): the shared folder system.
  // Chips filter the grid; the Folders button manages containers;
  // the detail sheet moves a photo between folders.
  const [folders, setFolders] = useState<FolderEntry[]>(initial.folders ?? []);
  const [unfiledCount, setUnfiledCount] = useState(initial.unfiledCount ?? 0);
  const [folderFilter, setFolderFilter] = useState<FolderFilter>("all");
  const [folderSheetOpen, setFolderSheetOpen] = useState(false);
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderParent, setNewFolderParent] = useState<string>("top");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [moveNewName, setMoveNewName] = useState("");
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const showSkeleton = useDelayedLoading(loading);
  const twoPane = useTwoPane();
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [busy, setBusy] = useState(false);
  // Hashtags (2026-12-01): one active filter tag, ANDed with the
  // category chip. The editor in the detail sheet starts
  // collapsed — an empty field must never read as homework.
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [tagCounts, setTagCounts] = useState<TagCount[] | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchList = useCallback(
    async (
      params: {
        category: string;
        q: string;
        tag: string | null;
        cursor: number | null;
        hidden: boolean;
        folder: FolderFilter;
      },
      append: boolean
    ) => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const url = new URL("/api/m/media", window.location.origin);
        url.searchParams.set("category", params.category);
        if (params.q) url.searchParams.set("q", params.q);
        if (params.tag) url.searchParams.set("tag", params.tag);
        if (params.folder !== "all") {
          url.searchParams.set("folderId", String(params.folder));
        }
        url.searchParams.set("limit", "24");
        if (params.cursor != null) url.searchParams.set("cursor", String(params.cursor));
        if (params.hidden) url.searchParams.set("hidden", "1");
        const res = await fetch(url.toString(), { signal: ctrl.signal });
        if (!res.ok) {
          setError("Couldn't load your photos. Please try again.");
          return;
        }
        const data = (await res.json()) as LibraryPhotoList;
        if (!params.hidden) {
          setCategories(data.categories ?? []);
          setFolders(data.folders ?? []);
          setUnfiledCount(data.unfiledCount ?? 0);
        }
        setHiddenTotal(data.hiddenTotal ?? 0);
        setItems((prev) => {
          if (!append) return data.items ?? [];
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...(data.items ?? []).filter((i) => !seen.has(i.id))];
        });
        setNextCursor(data.nextCursor ?? null);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError("Couldn't load your photos. Check your connection and try again.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  // Back button closes the sheet first (house sheet pattern).
  // Two-pane has no modal, so nothing is pushed there.
  useEffect(() => {
    if (!sheet || twoPane) return;
    const onPop = () => setSheet(null);
    window.history.pushState({ photoSheet: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [sheet, twoPane]);

  function closeSheet() {
    if (window.history.state?.photoSheet) window.history.back();
    else setSheet(null);
  }

  function openSheet(item: LibraryPhotoItem) {
    setTagsOpen(false);
    setTagDraft("");
    setTagError(null);
    setSheet({
      detail: detailFromItem(item, view === "hidden"),
      labelDraft: item.label ?? "",
      labelError: null,
      usageCount: null,
      freshUpload: false,
    });
    // Usage line (v1.1): how many live places still show this
    // photo. Best-effort — the sheet works without it.
    void (async () => {
      try {
        const res = await fetch(`/api/m/media/${item.id}`);
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          usage?: { count?: number };
          media?: {
            tags?: string[];
            folderId?: number | null;
            folderName?: string | null;
          };
        } | null;
        const count = data?.usage?.count;
        const serverTags = data?.media?.tags;
        const serverFolder = data?.media;
        setSheet((prev) => {
          if (!prev || prev.detail.id !== item.id) return prev;
          return {
            ...prev,
            ...(typeof count === "number" ? { usageCount: count } : {}),
            // The detail read is authoritative for hashtags + folder.
            ...(Array.isArray(serverTags) || serverFolder
              ? {
                  detail: {
                    ...prev.detail,
                    ...(Array.isArray(serverTags) ? { tags: serverTags } : {}),
                    ...(serverFolder && "folderId" in serverFolder
                      ? {
                          folderId: serverFolder.folderId ?? null,
                          folderName: serverFolder.folderName ?? null,
                        }
                      : {}),
                  },
                }
              : {}),
          };
        });
      } catch {
        /* offline — leave the line out */
      }
    })();
  }

  function chooseCategory(next: PhotoCategory | "all") {
    setCategory(next);
    void fetchList(
      { category: next, q, tag: activeTag, cursor: null, hidden: false, folder: folderFilter },
      false
    );
  }

  function chooseFolder(next: FolderFilter) {
    setFolderFilter(next);
    void fetchList(
      { category, q, tag: activeTag, cursor: null, hidden: false, folder: next },
      false
    );
  }

  function onSearchChange(value: string) {
    setQ(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void fetchList(
        { category, q: value, tag: activeTag, cursor: null, hidden: false, folder: folderFilter },
        false
      );
    }, 300);
  }

  function switchView(next: View) {
    setView(next);
    setSheet(null);
    void fetchList(
      { category: "all", q: "", tag: null, cursor: null, hidden: next === "hidden", folder: "all" },
      false
    );
    if (next === "main") {
      setCategory("all");
      setQ("");
      setActiveTag(null);
      setFolderFilter("all");
      setSearchOpen(false);
    }
  }

  function applyDetail(media: MobileMediaDetail) {
    setSheet((prev) =>
      prev && prev.detail.id === media.id
        ? { ...prev, detail: media, labelDraft: media.label ?? "" }
        : prev
    );
    setItems((prev) =>
      prev.map((i) =>
        i.id === media.id
          ? {
              ...i,
              alt: media.alt,
              label: media.label,
              category: media.category,
              tags: media.tags,
              folderId: media.folderId,
              folderName: media.folderName,
            }
          : i
      )
    );
  }

  async function loadTagCounts() {
    try {
      const res = await fetch("/api/m/media/tags");
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        tags?: TagCount[];
      } | null;
      setTagCounts(data?.tags ?? []);
    } catch {
      /* suggestions are best-effort */
    }
  }

  function applyTags(media: MobileMediaDetail) {
    setSheet((prev) =>
      prev && prev.detail.id === media.id ? { ...prev, detail: media } : prev
    );
    setItems((prev) =>
      prev.map((i) => (i.id === media.id ? { ...i, tags: media.tags } : i))
    );
  }

  /**
   * Save the whole hashtag array (each add/remove saves
   * immediately). The raw typed value goes to the server, which
   * normalizes + validates — the phone never silently mangles.
   */
  async function saveTags(next: string[]) {
    if (!sheet || tagBusy) return;
    const id = sheet.detail.id;
    setTagBusy(true);
    const outcome = await patchPhoto(id, { tags: next });
    setTagBusy(false);
    if (outcome.ok) {
      applyTags(outcome.media);
      setTagError(null);
      setTagDraft("");
      void loadTagCounts();
      // A live tag filter may no longer include this photo.
      if (
        view === "main" &&
        activeTag &&
        !outcome.media.tags.includes(activeTag)
      ) {
        setItems((prev) => prev.filter((i) => i.id !== id));
      }
    } else {
      const fieldMsg = outcome.fields
        ? Object.values(outcome.fields)[0]
        : undefined;
      setTagError(fieldMsg ?? outcome.message);
    }
  }

  function addTag(value: string) {
    if (!sheet) return;
    void saveTags([...sheet.detail.tags, value]);
  }

  function removeTag(tag: string) {
    if (!sheet) return;
    void saveTags(sheet.detail.tags.filter((t) => t !== tag));
  }

  function expandTags() {
    setTagsOpen(true);
    void loadTagCounts();
  }

  function openTagSheet() {
    setTagSheetOpen(true);
    void loadTagCounts();
  }

  function chooseTag(tag: string) {
    setActiveTag(tag);
    setTagSheetOpen(false);
    void fetchList(
      { category, q, tag, cursor: null, hidden: false, folder: folderFilter },
      false
    );
  }

  function clearTag() {
    setActiveTag(null);
    void fetchList(
      { category, q, tag: null, cursor: null, hidden: false, folder: folderFilter },
      false
    );
  }

  async function saveLabel() {
    if (!sheet || busy) return;
    const next = sheet.labelDraft.trim();
    const current = sheet.detail.label ?? "";
    if (next === current) return;
    setBusy(true);
    const outcome = await patchPhoto(sheet.detail.id, {
      caption: next === "" ? null : next,
    });
    setBusy(false);
    if (outcome.ok) {
      applyDetail(outcome.media);
    } else {
      setSheet((prev) =>
        prev
          ? { ...prev, labelError: outcome.fields?.caption ?? outcome.message }
          : prev
      );
    }
  }

  async function saveCategory(next: PhotoCategory) {
    if (!sheet || busy) return;
    if (next === sheet.detail.category) {
      // Fresh upload: tapping the stored group just confirms it.
      if (sheet.freshUpload) {
        setSheet((prev) => (prev ? { ...prev, freshUpload: false } : prev));
      }
      return;
    }
    setBusy(true);
    const outcome = await patchPhoto(sheet.detail.id, { category: next });
    setBusy(false);
    if (outcome.ok) {
      applyDetail(outcome.media);
      setSheet((prev) => (prev ? { ...prev, freshUpload: false } : prev));
      // The grid filter may no longer include this photo.
      if (view === "main" && category !== "all" && next !== category) {
        setItems((prev) => prev.filter((i) => i.id !== outcome.media.id));
      }
    } else {
      showToast(outcome.message, { variant: "error" });
    }
  }

  // ---- Folder filing (parity fix slice F) ----

  /** Re-read the folder list + counts (after any folder change). */
  async function refreshFolders() {
    try {
      const res = await fetch("/api/m/folders");
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        folders?: FolderEntry[];
        unfiledCount?: number;
      } | null;
      if (data?.folders) setFolders(data.folders);
      if (typeof data?.unfiledCount === "number") {
        setUnfiledCount(data.unfiledCount);
      }
    } catch {
      /* counts are best-effort */
    }
  }

  /** Move the sheet's photo into a folder (or unfile it). */
  async function movePhotoToFolder(folderId: number | null) {
    if (!sheet || busy) return;
    if (folderId === sheet.detail.folderId) {
      setMoveSheetOpen(false);
      return;
    }
    setBusy(true);
    const outcome = await patchPhoto(sheet.detail.id, { folderId });
    setBusy(false);
    if (!outcome.ok) {
      showToast(outcome.message, { variant: "error" });
      return;
    }
    applyDetail(outcome.media);
    setMoveSheetOpen(false);
    setMoveNewName("");
    void refreshFolders();
    // The grid filter may no longer include this photo.
    if (
      view === "main" &&
      folderFilter !== "all" &&
      ((folderFilter === "unfiled" && folderId !== null) ||
        (typeof folderFilter === "number" && folderId !== folderFilter))
    ) {
      setItems((prev) => prev.filter((i) => i.id !== outcome.media.id));
    }
    showToast(
      folderId === null
        ? "Photo unfiled."
        : `Moved to ${outcome.media.folderName ?? "folder"}.`,
      { variant: "success" }
    );
  }

  async function createFolderFromSheet() {
    const name = newFolderName.trim();
    if (!name || folderBusy) return;
    setFolderBusy(true);
    setFolderError(null);
    const parentId =
      newFolderParent === "top" ? null : parseInt(newFolderParent, 10);
    const outcome = await folderMutation("/api/m/folders", "POST", {
      name,
      parentId,
    });
    setFolderBusy(false);
    if (!outcome.ok) {
      setFolderError(outcome.message);
      return;
    }
    setNewFolderName("");
    setNewFolderParent("top");
    await refreshFolders();
    showToast("Folder created.", { variant: "success" });
  }

  async function renameFolderFromSheet(id: number) {
    const name = renameDraft.trim();
    if (!name || folderBusy) return;
    setFolderBusy(true);
    setFolderError(null);
    const outcome = await folderMutation(`/api/m/folders/${id}`, "PATCH", {
      name,
    });
    setFolderBusy(false);
    if (!outcome.ok) {
      setFolderError(outcome.message);
      return;
    }
    setRenamingId(null);
    await refreshFolders();
    // Path labels on visible photos may have changed.
    void fetchList(
      { category, q, tag: activeTag, cursor: null, hidden: false, folder: folderFilter },
      false
    );
    showToast("Folder renamed.", { variant: "success" });
  }

  async function deleteFolderFromSheet(id: number) {
    if (folderBusy) return;
    setFolderBusy(true);
    setFolderError(null);
    const outcome = await folderMutation(`/api/m/folders/${id}`, "DELETE");
    setFolderBusy(false);
    if (!outcome.ok) {
      setFolderError(outcome.message);
      return;
    }
    setConfirmDeleteId(null);
    await refreshFolders();
    // If we were browsing the deleted folder, fall back to all.
    const nextFilter = folderFilter === id ? "all" : folderFilter;
    if (nextFilter !== folderFilter) setFolderFilter(nextFilter);
    void fetchList(
      { category, q, tag: activeTag, cursor: null, hidden: false, folder: nextFilter },
      false
    );
    showToast("Folder deleted. Its photos are unfiled.", {
      variant: "success",
    });
  }

  /** Create a folder from the move sheet, then file the photo in it. */
  async function createAndMove() {
    const name = moveNewName.trim();
    if (!name || folderBusy || !sheet) return;
    setFolderBusy(true);
    const outcome = await folderMutation("/api/m/folders", "POST", {
      name,
      parentId: null,
    });
    setFolderBusy(false);
    if (!outcome.ok) {
      showToast(outcome.message, { variant: "error" });
      return;
    }
    const created = outcome.data.folder as FolderEntry | undefined;
    if (created?.id) {
      await movePhotoToFolder(created.id);
    } else {
      setMoveSheetOpen(false);
      void refreshFolders();
    }
  }

  /**
   * "Add photo" (v1.2): one file at a time through pipeline A
   * (no kind, no category — she files it in the sheet that opens
   * on the new photo, chips unset). Upload-retry helper so a
   * sleeping phone resumes instead of losing the photo.
   */
  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // same file can be picked again
    if (!file || uploading) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetchWithUploadRetry("/api/m/itinerary-photos", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: form,
      });
      const data = (await res.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!res.ok || typeof data?.id !== "number") {
        const message =
          (data?.error as { message?: string } | undefined)?.message ??
          "Couldn't add that photo. Please try again.";
        showToast(message, { variant: "error" });
        return;
      }
      const newId = data.id;
      if (typeof newId === "number") {
        setNewPhotoId(newId);
        setTimeout(() => setNewPhotoId(null), 1600);
      }
      // Authoritative detail + usage for the sheet.
      let detail: MobileMediaDetail | null = null;
      let usageCount: number | null = null;
      try {
        const detailRes = await fetch(`/api/m/media/${newId}`);
        if (detailRes.ok) {
          const payload = (await detailRes.json().catch(() => null)) as {
            media?: MobileMediaDetail;
            usage?: { count?: number };
          } | null;
          detail = payload?.media ?? null;
          usageCount =
            typeof payload?.usage?.count === "number" ? payload.usage.count : null;
        }
      } catch {
        /* fall through to the minimal detail below */
      }
      if (!detail && typeof data.path === "string") {
        detail = {
          id: newId,
          path: data.path,
          thumbPath: data.path.replace(/\.webp$/, "-320.webp"),
          previewPath: photoVariantPath(data.path),
          alt: null,
          label: null,
          category: "other",
          hidden: false,
          uploadedAt: null,
          fileName: file.name,
          tags: [],
          folderId: null,
          folderName: null,
        };
      }
      void fetchList(
        { category, q, tag: activeTag, cursor: null, hidden: false, folder: folderFilter },
        false
      );
      if (detail) {
        setTagsOpen(false);
        setTagDraft("");
        setTagError(null);
        setSheet({
          detail,
          labelDraft: detail.label ?? "",
          labelError: null,
          usageCount,
          freshUpload: true,
        });
      } else {
        showToast("Photo added.", { variant: "success" });
      }
    } catch {
      showToast("Couldn't add that photo. Check your connection and try again.", {
        variant: "error",
      });
    } finally {
      setUploading(false);
    }
  }

  async function setHidden(hidden: boolean) {
    if (!sheet || busy) return;
    const id = sheet.detail.id;
    setBusy(true);
    const outcome = await patchPhoto(id, { hidden });
    setBusy(false);
    if (!outcome.ok) {
      showToast(outcome.message, { variant: "error" });
      return;
    }
    closeSheet();
    setItems((prev) => prev.filter((i) => i.id !== id));
    setHiddenTotal((n) => Math.max(0, n + (hidden ? 1 : -1)));
    showToast(hidden ? "Photo hidden." : "Photo put back.", {
      variant: "success",
      duration: UNDO_MS,
      actions: [
        {
          label: "Undo",
          onClick: () => {
            void (async () => {
              const undone = await patchPhoto(id, { hidden: !hidden });
              if (undone.ok) {
                setHiddenTotal((n) => Math.max(0, n + (hidden ? -1 : 1)));
                void fetchList(
                  {
                    category,
                    q,
                    tag: activeTag,
                    cursor: null,
                    hidden: view === "hidden",
                    folder: folderFilter,
                  },
                  false
                );
              }
            })();
          },
        },
      ],
    });
    if (!hidden && view === "hidden" && hiddenTotal - 1 <= 0) {
      switchView("main");
    }
  }

  // UI round 2 Drop 3: the photo detail renders in a Sheet on
  // phone and inline in the right pane in two-pane tablet mode.
  function renderDetailFooter() {
    if (!sheet) return null;
    return (
      sheet.detail.hidden ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void setHidden(false)}
          className={CTA_PRIMARY}
        >
          <Eye size={18} aria-hidden="true" />
          Put back
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void setHidden(true)}
          className={CTA_SECONDARY}
        >
          <EyeOff size={18} aria-hidden="true" />
          Hide photo
        </button>
      )
    );
  }

  function renderDetailBody() {
    if (!sheet) return null;
    const currentTags = sheet.detail.tags;
    const slug = draftSlug(tagDraft);
    const suggestions = (tagCounts ?? [])
      .filter((t) => !currentTags.includes(t.tag))
      .filter((t) => (slug ? t.tag.startsWith(slug) : true))
      .slice(0, 6);
    const showCreate =
      slug !== "" &&
      !currentTags.includes(slug) &&
      !(tagCounts ?? []).some((t) => t.tag === slug);
    const atTagCap = currentTags.length >= 10;
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized photo variant */}
        <img
          src={photoUrl(sheet.detail.previewPath)}
        alt={sheet.detail.alt ?? ""}
        className="w-full max-h-[40vh] object-contain rounded-ui border border-ui-border bg-ui-sunken mb-4"
      />

      <Field label="Label" htmlFor="photo-label">
      <input
        id="photo-label"
        type="text"
        value={sheet.labelDraft}
        disabled={busy}
        onChange={(e) =>
          setSheet((prev) =>
            prev ? { ...prev, labelDraft: e.target.value, labelError: null } : prev
          )
        }
        onBlur={() => void saveLabel()}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        placeholder="e.g. Hotel Niwa Tokyo"
        className={INPUT}
      />
      </Field>
      {sheet.labelError ? (
        <p className="text-ui-danger text-ui-secondary mt-1">{sheet.labelError}</p>
      ) : (
        <p className="text-ui-caption text-ui-muted mt-1 mb-4">
          Helps you find this photo later.
        </p>
      )}

      {/* Hashtags: quiet and collapsed until tapped — optional,
          never homework. Each add/remove saves right away. */}
      <div className="mb-4">
        {!tagsOpen ? (
          <button
            type="button"
            onClick={expandTags}
            aria-expanded={false}
            className="w-full min-h-11 flex items-center gap-2 text-left rounded-ui focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Tag size={16} aria-hidden="true" className="shrink-0 text-ui-muted" />
            {currentTags.length === 0 ? (
              <span className="font-sans text-ui-secondary text-ui-muted">
                Add hashtags
              </span>
            ) : (
              <span className="flex flex-wrap gap-1.5">
                {currentTags.map((t) => (
                  <span
                    key={t}
                    className="rounded-full border border-ui-border-strong bg-surface px-2.5 py-1 font-sans text-ui-caption font-medium text-ui-text"
                  >
                    #{t}
                  </span>
                ))}
              </span>
            )}
            <ChevronDown
              size={16}
              aria-hidden="true"
              className="ml-auto shrink-0 text-ui-muted"
            />
          </button>
        ) : (
          <div>
            <p className="font-sans text-ui-secondary font-medium text-ui-text">
              Hashtags
            </p>
            <p className="text-ui-caption text-ui-muted mt-0.5 mb-2">
              Add hashtags to find this later.
            </p>
            {currentTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {currentTags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-full border border-ui-border-strong bg-surface pl-2.5 pr-1 py-1 font-sans text-ui-caption font-medium text-ui-text"
                  >
                    #{t}
                    <button
                      type="button"
                      disabled={tagBusy}
                      aria-label={`Remove #${t}`}
                      onClick={() => removeTag(t)}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {atTagCap ? (
              <p className="text-ui-caption text-ui-muted">
                That&apos;s the most hashtags one photo can have.
              </p>
            ) : (
              <>
                <input
                  type="text"
                  value={tagDraft}
                  disabled={tagBusy}
                  onChange={(e) => {
                    setTagDraft(e.target.value);
                    setTagError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && tagDraft.trim() !== "") {
                      e.preventDefault();
                      addTag(tagDraft);
                    }
                  }}
                  placeholder="e.g. japan"
                  aria-label="Add a hashtag"
                  autoCapitalize="none"
                  autoCorrect="off"
                  className={INPUT}
                />
                {(suggestions.length > 0 || showCreate) && (
                  <div className="mt-1">
                    {suggestions.map((s) => (
                      <button
                        key={s.tag}
                        type="button"
                        disabled={tagBusy}
                        onClick={() => addTag(s.tag)}
                        className="w-full min-h-11 flex items-center justify-between px-2 rounded-ui font-sans text-ui-secondary text-ui-text hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                      >
                        <span>#{s.tag}</span>
                        <span className="text-ui-caption text-ui-muted">
                          {s.count}
                        </span>
                      </button>
                    ))}
                    {showCreate && (
                      <button
                        type="button"
                        disabled={tagBusy}
                        onClick={() => addTag(tagDraft)}
                        className="w-full min-h-11 flex items-center px-2 rounded-ui font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                      >
                        Create #{slug}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
            {tagError && (
              <p className="text-ui-danger text-ui-secondary mt-1">{tagError}</p>
            )}
          </div>
        )}
      </div>

      <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">Group</p>
      <div className="flex flex-wrap gap-2 mb-6" role="group" aria-label="Group">
        {PHOTO_CATEGORIES.map((c) => {
          const selected =
            !sheet.freshUpload && sheet.detail.category === c.slug;
          return (
            <button
              key={c.slug}
              type="button"
              disabled={busy}
              aria-pressed={selected}
              onClick={() => void saveCategory(c.slug)}
              className={`rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${
                selected
                  ? "bg-primary text-[var(--color-on-primary)]"
                  : "border border-ui-border-strong bg-surface text-ui-text"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {/* Folder filing (parity fix slice F): same folders as the
          computer's Media page. One line + one button — filing is
          optional, never homework. */}
      <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">Folder</p>
      <div className="flex items-center gap-2 mb-6">
        <Folder size={16} aria-hidden="true" className="shrink-0 text-ui-muted" />
        <span className="flex-1 min-w-0 truncate font-sans text-ui-secondary text-ui-text">
          {sheet.detail.folderName ?? "No folder"}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setMoveNewName("");
            setMoveSheetOpen(true);
          }}
          className="shrink-0 rounded-full border border-ui-border-strong bg-surface px-3 min-h-11 font-sans text-ui-secondary font-medium text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          Move to folder
        </button>
      </div>

      {sheet.usageCount !== null && (
        <p className="text-ui-secondary text-ui-muted mb-3">
          {sheet.usageCount === 0
            ? "Not used yet."
            : `Used in ${sheet.usageCount} ${
                sheet.usageCount === 1 ? "place" : "places"
              }${sheet.detail.hidden ? "." : " — hiding only removes it from pickers."}`}
        </p>
      )}

      {!sheet.detail.hidden && (
        <p className="text-ui-caption text-ui-muted text-center">
          Hiding takes it out of photo pickers. Trips and posts already
          using it keep showing it.
        </p>
      )}
      </>
    );
  }

  const isHiddenView = view === "hidden";

  return (
    <div className={twoPane ? "flex items-start gap-4" : ""}>
      <div className={twoPane ? "w-[340px] shrink-0" : ""}>
      {isHiddenView ? (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => switchView("main")}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline min-h-11 inline-flex items-center gap-1"
          >
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            All photos
          </button>
          <p className="text-ui-secondary text-ui-muted">
            Hidden photos don&apos;t show in photo pickers. Put one back to use it
            again.
          </p>
        </div>
      ) : (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Choose a photo to add"
            onChange={(e) => void onPickFile(e)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full mb-3 rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium font-sans min-h-11 inline-flex items-center justify-center gap-2 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
          >
            <ImagePlus size={18} aria-hidden="true" />
            {uploading ? "Adding…" : "Add photo"}
          </button>

          <div className="flex items-center justify-between mb-2">
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 flex-1">
              <button
                type="button"
                onClick={() => chooseCategory("all")}
                aria-pressed={category === "all"}
                className={`shrink-0 rounded-full border px-3 py-2 text-ui-secondary font-medium font-sans ${
                  category === "all"
                    ? "bg-primary text-[var(--color-on-primary)] border-primary"
                    : "bg-surface text-ui-text border-ui-border-strong"
                }`}
              >
                All
              </button>
              {categories.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => chooseCategory(c.slug)}
                  aria-pressed={category === c.slug}
                  className={`shrink-0 rounded-full border px-3 py-2 text-ui-secondary font-medium font-sans ${
                    category === c.slug
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "bg-surface text-ui-text border-ui-border-strong"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setFolderError(null);
                setRenamingId(null);
                setConfirmDeleteId(null);
                setFolderSheetOpen(true);
              }}
              aria-haspopup="dialog"
              className="shrink-0 ml-2 inline-flex h-11 items-center gap-1.5 rounded-ui px-2 font-sans text-ui-secondary font-medium text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Folder size={18} aria-hidden="true" />
              Folders
            </button>
            <button
              type="button"
              onClick={openTagSheet}
              aria-haspopup="dialog"
              className="shrink-0 ml-2 inline-flex h-11 items-center gap-1.5 rounded-ui px-2 font-sans text-ui-secondary font-medium text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Tag size={18} aria-hidden="true" />
              Tags
            </button>
            <button
              type="button"
              aria-label="Search photos"
              aria-pressed={searchOpen}
              onClick={() => setSearchOpen((v) => !v)}
              className="shrink-0 ml-1 flex h-11 w-11 items-center justify-center rounded-ui text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Search size={20} aria-hidden="true" />
            </button>
          </div>

          {folders.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 mb-2" role="group" aria-label="Folders">
              <button
                type="button"
                onClick={() => chooseFolder("all")}
                aria-pressed={folderFilter === "all"}
                className={`shrink-0 rounded-full border px-3 py-2 text-ui-secondary font-medium font-sans inline-flex items-center gap-1.5 ${
                  folderFilter === "all"
                    ? "bg-primary text-[var(--color-on-primary)] border-primary"
                    : "bg-surface text-ui-text border-ui-border-strong"
                }`}
              >
                <Folder size={14} aria-hidden="true" />
                All folders
              </button>
              {(unfiledCount > 0 || folderFilter === "unfiled") && (
                <button
                  type="button"
                  onClick={() => chooseFolder("unfiled")}
                  aria-pressed={folderFilter === "unfiled"}
                  className={`shrink-0 rounded-full border px-3 py-2 text-ui-secondary font-medium font-sans ${
                    folderFilter === "unfiled"
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "bg-surface text-ui-text border-ui-border-strong"
                  }`}
                >
                  Unfiled ({unfiledCount})
                </button>
              )}
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => chooseFolder(f.id)}
                  aria-pressed={folderFilter === f.id}
                  className={`shrink-0 rounded-full border px-3 py-2 text-ui-secondary font-medium font-sans ${
                    folderFilter === f.id
                      ? "bg-primary text-[var(--color-on-primary)] border-primary"
                      : "bg-surface text-ui-text border-ui-border-strong"
                  }`}
                >
                  {f.pathLabel} ({f.count})
                </button>
              ))}
            </div>
          )}

          {activeTag && (
            <div className="mb-2">
              <button
                type="button"
                onClick={clearTag}
                aria-label={`Remove hashtag filter #${activeTag}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary text-[var(--color-on-primary)] px-3 min-h-9 font-sans text-ui-secondary font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                #{activeTag}
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {searchOpen && (
            <input
              type="search"
              value={q}
              autoFocus
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search by label, file name or #hashtag"
              className={`${INPUT} mb-3`}
            />
          )}

          {hiddenTotal > 0 && (
            <div className="mb-3 text-right">
              <button
                type="button"
                onClick={() => switchView("hidden")}
                className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline min-h-11 inline-flex items-center"
              >
                Hidden ({hiddenTotal})
              </button>
            </div>
          )}
        </>
      )}

      {error && <p className="text-ui-danger text-ui-secondary mb-2">{error}</p>}

      {loading ? (
        showSkeleton ? (
          <SkeletonGrid className={twoPane ? "grid-cols-3" : undefined} />
        ) : null
      ) : items.length === 0 ? (
        isHiddenView ? (
          <EmptyState
            icon={EyeOff}
            title="Nothing hidden"
            body="Photos you hide will wait here until you put them back."
          />
        ) : activeTag ? (
          <EmptyState icon={Tag} title={`No photos tagged #${activeTag}`} />
        ) : folderFilter === "unfiled" ? (
          <EmptyState
            icon={Folder}
            title="Nothing unfiled"
            body="Every photo is in a folder."
          />
        ) : typeof folderFilter === "number" ? (
          <EmptyState
            icon={Folder}
            title="No photos in this folder"
            body="Open a photo and tap Move to folder to put it here."
          />
        ) : q ? (
          <EmptyState icon={Search} title="No photos match that search" />
        ) : (
          <EmptyState
            icon={ImageIcon}
            title="No photos yet"
            body="Tap Add photo to put one here. Photos from trips and posts show up here too."
          />
        )
      ) : (
        <>
          <div className={`grid gap-2 ${twoPane ? "grid-cols-3" : "grid-cols-3 md:grid-cols-4 lg:grid-cols-5"}`}>
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openSheet(item)}
                className={`text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-ui ${item.id === newPhotoId ? "animate-new-item" : ""}`}
                title={item.label ?? undefined}
              >
                <PhotoTile src={photoUrl(item.thumbPath)} alt={item.alt ?? ""} />
                {item.label && (
                  <span className="block text-ui-caption text-ui-muted truncate mt-1">
                    {item.label}
                  </span>
                )}
                {item.folderName && folderFilter === "all" && (
                  <span className="flex items-center gap-1 text-ui-caption text-ui-muted truncate mt-0.5">
                    <Folder size={11} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{item.folderName}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
          {nextCursor != null && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() =>
                void fetchList(
                  { category, q, tag: activeTag, cursor: nextCursor, hidden: isHiddenView, folder: folderFilter },
                  true
                )
              }
              className="w-full mt-3 py-2 text-ui-secondary font-sans border border-ui-border-strong rounded-ui text-ui-muted hover:border-primary hover:text-primary disabled:opacity-50 min-h-11"
            >
              {loadingMore ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}

      </div>

      {twoPane && (
        <div className="min-w-0 flex-1">
          {sheet ? (
            <div className="rounded-ui-lg border border-ui-border bg-surface shadow-card">
              <div className="flex items-center justify-between px-4 pt-3">
                <p className="font-sans text-ui-row font-semibold text-ui-text">Photo</p>
                <IconButton icon={X} label="Close photo details" onClick={closeSheet} />
              </div>
              <div className="px-4 py-3">{renderDetailBody()}</div>
              <div className="border-t border-ui-border px-4 py-3">{renderDetailFooter()}</div>
            </div>
          ) : (
            <p className="text-ui-secondary text-ui-muted">
              Tap a photo to see its details.
            </p>
          )}
        </div>
      )}

      {sheet && !twoPane && (
        <Sheet
          title="Photo"
          ariaLabel="Photo details"
          onClose={closeSheet}
          footer={renderDetailFooter()}
        >
          {renderDetailBody()}
        </Sheet>
      )}

      {folderSheetOpen && (
        <Sheet
          title="Folders"
          ariaLabel="Manage photo folders"
          onClose={() => setFolderSheetOpen(false)}
        >
          <p className="text-ui-secondary text-ui-muted mb-3">
            Folders you make here show on the computer too.
          </p>
          {folders.length === 0 ? (
            <p className="text-ui-secondary text-ui-muted mb-4">
              No folders yet. Make one below, then open a photo and tap
              Move to folder.
            </p>
          ) : (
            <div className="mb-4">
              {folders.map((f) => (
                <div key={f.id} className="border-b border-ui-border py-1">
                  {renamingId === f.id ? (
                    <div className="flex items-center gap-2 py-1">
                      <input
                        type="text"
                        value={renameDraft}
                        disabled={folderBusy}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void renameFolderFromSheet(f.id);
                        }}
                        aria-label={`Rename ${f.pathLabel}`}
                        autoFocus
                        className={INPUT}
                      />
                      <button
                        type="button"
                        disabled={folderBusy || renameDraft.trim() === ""}
                        onClick={() => void renameFolderFromSheet(f.id)}
                        className="shrink-0 rounded-ui bg-primary px-3 min-h-11 font-sans text-ui-secondary font-medium text-[var(--color-on-primary)] disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={folderBusy}
                        onClick={() => setRenamingId(null)}
                        className="shrink-0 px-2 min-h-11 font-sans text-ui-secondary text-ui-muted disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : confirmDeleteId === f.id ? (
                    <div className="py-1">
                      <p className="font-sans text-ui-secondary text-ui-text mb-2">
                        Delete “{f.pathLabel}”? Photos in it stay in your
                        library, just unfiled.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={folderBusy}
                          onClick={() => void deleteFolderFromSheet(f.id)}
                          className="rounded-ui bg-[var(--color-danger,#b3261e)] px-3 min-h-11 font-sans text-ui-secondary font-medium text-white disabled:opacity-50"
                        >
                          {folderBusy ? "Deleting…" : "Delete folder"}
                        </button>
                        <button
                          type="button"
                          disabled={folderBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 min-h-11 font-sans text-ui-secondary text-ui-muted disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setFolderSheetOpen(false);
                          chooseFolder(f.id);
                        }}
                        className="flex-1 min-w-0 min-h-11 flex items-center gap-2 px-2 rounded-ui text-left font-sans text-ui-secondary text-ui-text hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Folder size={16} aria-hidden="true" className="shrink-0 text-ui-muted" />
                        <span className="flex-1 truncate font-medium">{f.pathLabel}</span>
                        <span className="text-ui-caption text-ui-muted">{f.count}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Rename ${f.pathLabel}`}
                        onClick={() => {
                          setRenamingId(f.id);
                          setRenameDraft(f.name);
                          setConfirmDeleteId(null);
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${f.pathLabel}`}
                        onClick={() => {
                          setConfirmDeleteId(f.id);
                          setRenamingId(null);
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-ui-muted hover:text-ui-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <p className="font-sans text-ui-secondary font-medium text-ui-text mb-2">
            New folder
          </p>
          <div className="flex flex-col gap-2">
            <input
              type="text"
              value={newFolderName}
              disabled={folderBusy}
              onChange={(e) => {
                setNewFolderName(e.target.value);
                setFolderError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void createFolderFromSheet();
              }}
              placeholder="e.g. Japan 2026"
              aria-label="New folder name"
              className={INPUT}
            />
            {folders.length > 0 && (
              <select
                value={newFolderParent}
                disabled={folderBusy}
                onChange={(e) => setNewFolderParent(e.target.value)}
                aria-label="Put the new folder inside"
                className={INPUT}
              >
                <option value="top">Top level (not inside another folder)</option>
                {folders.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    Inside {f.pathLabel}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={folderBusy || newFolderName.trim() === ""}
              onClick={() => void createFolderFromSheet()}
              className="rounded-ui bg-primary px-3 min-h-11 font-sans text-ui-secondary font-medium text-[var(--color-on-primary)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <FolderPlus size={16} aria-hidden="true" />
              {folderBusy ? "Creating…" : "Create folder"}
            </button>
            {folderError && (
              <p className="text-ui-danger text-ui-secondary">{folderError}</p>
            )}
          </div>
        </Sheet>
      )}

      {moveSheetOpen && sheet && (
        <Sheet
          title="Move to folder"
          ariaLabel="Move photo to a folder"
          onClose={() => setMoveSheetOpen(false)}
        >
          <div className="mb-4">
            <button
              type="button"
              disabled={busy || folderBusy}
              onClick={() => void movePhotoToFolder(null)}
              aria-pressed={sheet.detail.folderId === null}
              className="w-full min-h-11 flex items-center gap-2 px-2 rounded-ui font-sans text-ui-secondary text-ui-text hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <span className="flex-1 text-left">No folder (unfiled)</span>
              {sheet.detail.folderId === null && (
                <Check size={16} aria-hidden="true" className="text-[var(--color-primary-text)]" />
              )}
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                disabled={busy || folderBusy}
                onClick={() => void movePhotoToFolder(f.id)}
                aria-pressed={sheet.detail.folderId === f.id}
                className="w-full min-h-11 flex items-center gap-2 px-2 rounded-ui font-sans text-ui-secondary text-ui-text hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
              >
                <Folder size={16} aria-hidden="true" className="shrink-0 text-ui-muted" />
                <span className="flex-1 truncate text-left">{f.pathLabel}</span>
                <span className="text-ui-caption text-ui-muted">{f.count}</span>
                {sheet.detail.folderId === f.id && (
                  <Check size={16} aria-hidden="true" className="text-[var(--color-primary-text)]" />
                )}
              </button>
            ))}
          </div>
          <p className="font-sans text-ui-secondary font-medium text-ui-text mb-2">
            New folder
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={moveNewName}
              disabled={folderBusy}
              onChange={(e) => setMoveNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void createAndMove();
              }}
              placeholder="e.g. Japan 2026"
              aria-label="New folder name"
              className={INPUT}
            />
            <button
              type="button"
              disabled={folderBusy || moveNewName.trim() === ""}
              onClick={() => void createAndMove()}
              className="shrink-0 rounded-ui bg-primary px-3 min-h-11 font-sans text-ui-secondary font-medium text-[var(--color-on-primary)] disabled:opacity-50"
            >
              {folderBusy ? "Creating…" : "Create & move"}
            </button>
          </div>
        </Sheet>
      )}

      {tagSheetOpen && (
        <Sheet
          title="Hashtags"
          ariaLabel="Filter photos by hashtag"
          onClose={() => setTagSheetOpen(false)}
        >
          {tagCounts === null ? (
            <p className="text-ui-secondary text-ui-muted">Loading…</p>
          ) : tagCounts.length === 0 ? (
            <p className="text-ui-secondary text-ui-muted">
              No hashtags yet. Open a photo and tap Add hashtags.
            </p>
          ) : (
            <div>
              {tagCounts.map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  onClick={() => chooseTag(t.tag)}
                  aria-pressed={activeTag === t.tag}
                  className="w-full min-h-11 flex items-center justify-between px-2 rounded-ui font-sans text-ui-secondary text-ui-text hover:bg-ui-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="font-medium">#{t.tag}</span>
                  <span className="text-ui-caption text-ui-muted">{t.count}</span>
                </button>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </div>
  );
}
