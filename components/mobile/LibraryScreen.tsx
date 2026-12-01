"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "isomorphic-dompurify";
import {
  Check,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Luggage,
  Paperclip,
  PenLine,
  Plus,
  Type,
  Upload,
  X,
} from "lucide-react";
import type {
  MobileLibraryItem,
  MobileLibraryItemDetail,
} from "@/lib/mobile-api/library";
import { PURIFY_CONFIG } from "@/lib/editor/extensions";
import { compressImage } from "./imageCompress";
import { mutationFetch, trackMutation } from "@/lib/client/pending-mutations";
import { fetchWithUploadRetry } from "@/lib/client/upload-retry";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { IconBadge } from "@/components/ui/IconBadge";
import { IconButton } from "@/components/ui/IconButton";
import { Field, INPUT_CLASSES, TEXTAREA_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { CTA_DANGER, CTA_DANGER_SOLID, CTA_PRIMARY, CTA_SECONDARY } from "@/components/ui/cta-classes";
import { ListGroup } from "@/components/ui/ListGroup";
import { ListRow } from "@/components/ui/ListRow";

/**
 * Saved guides & files (phone). The reusable pool Myah attaches
 * to trip walls: upload a PDF/photo or write a note once, then
 * drop it onto any trip. Sheets for create/edit, delete with
 * Undo, "Add to a trip" reuses the wall attach endpoint.
 */

const CATEGORIES = ["guide", "checklist", "faq", "alert", "document", "other"] as const;
type Category = (typeof CATEGORIES)[number];

const CATEGORY_LABEL: Record<Category, string> = {
  guide: "Guide",
  checklist: "Checklist",
  faq: "FAQ",
  alert: "Alert",
  document: "Document",
  other: "Other",
};

const TYPE_ICON = { pdf: FileText, image: ImageIcon, text: Type } as const;

const CAMERA_ROLL_RE = /^(IMG|PXL|DSC|Screenshot)[_ -]?\d/i;
const DRAFT_KEY = "mct:library-draft";
const UNDO_MS = 8000; // house undo-toast timing (WallScreen, NoticesManager)

function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  if (CAMERA_ROLL_RE.test(base)) return "";
  return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function usageLine(item: MobileLibraryItem): string {
  const cat = CATEGORY_LABEL[item.category] ?? "Other";
  if (item.usageCount > 0) {
    return `${cat} · On ${item.usageCount} trip${item.usageCount === 1 ? "" : "s"}`;
  }
  return cat;
}

interface PortalPick {
  id: number;
  name: string;
  departureDate: string | null;
  returnDate: string | null;
}

interface CreateState {
  step: "choose" | "file" | "text";
  file: File | null;
  title: string;
  text: string;
  category: Category;
  description: string;
  showDescription: boolean;
  idempotencyKey: string;
}

interface EditState {
  detail: MobileLibraryItemDetail;
  title: string;
  category: Category;
  description: string;
  showDescription: boolean;
  text: string;
}

type Toast =
  | { kind: "undo-delete"; item: MobileLibraryItem }
  | { kind: "saved"; item: MobileLibraryItem }
  | { kind: "message"; text: string };

const PRIMARY_BTN =
  "rounded-ui bg-primary text-[var(--color-on-primary)] text-ui-secondary font-medium font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";
const SECONDARY_BTN =
  "rounded-ui border border-ui-border-strong bg-surface text-ui-text text-ui-secondary font-medium font-sans min-h-11 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50";
const INPUT = INPUT_CLASSES;

function CategoryChips({
  value,
  onChange,
  label,
}: {
  value: Category;
  onChange: (c: Category) => void;
  label: string;
}) {
  return (
    <>
      <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">{label}</p>
      <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label={label}>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={value === c}
            onClick={() => onChange(c)}
            className={`rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              value === c
                ? "bg-primary text-[var(--color-on-primary)]"
                : "border border-ui-border-strong bg-surface text-ui-text"
            }`}
          >
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
    </>
  );
}

export default function LibraryScreen({
  initialItems,
  portals,
}: {
  initialItems: MobileLibraryItem[];
  portals: PortalPick[];
}) {
  const [items, setItems] = useState<MobileLibraryItem[]>(initialItems);
  const [newItemId, setNewItemId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<Category | "all">("all");
  const [create, setCreate] = useState<CreateState | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [tripPicker, setTripPicker] = useState<MobileLibraryItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MobileLibraryItem | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const createFileRef = useRef<HTMLInputElement>(null);
  const replaceFileRef = useRef<HTMLInputElement>(null);

  // Back button closes whichever sheet is open (WallScreen pattern).
  useEffect(() => {
    if (!create) return;
    const onPop = () => setCreate(null);
    window.history.pushState({ libraryCreate: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [create]);

  useEffect(() => {
    if (!edit) return;
    const onPop = () => setEdit(null);
    window.history.pushState({ libraryEdit: true }, "");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [edit]);

  useEffect(() => {
    if (!tripPicker) return;
    const onPop = () => setTripPicker(null);
    // Coming straight from the edit sheet: take over its history entry
    // instead of pushing a second one (which a pending back() would pop).
    if (window.history.state?.libraryEdit) {
      window.history.replaceState({ libraryTripPicker: true }, "");
    } else {
      window.history.pushState({ libraryTripPicker: true }, "");
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [tripPicker]);

  function closeCreate() {
    if (window.history.state?.libraryCreate) window.history.back();
    else setCreate(null);
  }
  function closeEdit() {
    if (window.history.state?.libraryEdit) window.history.back();
    else setEdit(null);
  }
  function closeTripPicker() {
    if (window.history.state?.libraryTripPicker) window.history.back();
    else setTripPicker(null);
  }

  function showToast(next: Toast) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), UNDO_MS);
  }

  async function refetch() {
    try {
      const res = await fetch("/api/m/library");
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.items)) setItems(data.items);
    } catch {
      // ignore
    }
  }

  // --- Create ---

  function openCreate(step: "choose" | "file" | "text" = "choose") {
    setError(null);
    let draft: Partial<CreateState> = {};
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) draft = JSON.parse(raw) as Partial<CreateState>;
    } catch {
      // ignore
    }
    setCreate({
      step,
      file: null,
      title: draft.title ?? "",
      text: draft.text ?? "",
      category: draft.category ?? "guide",
      description: draft.description ?? "",
      showDescription: Boolean(draft.description),
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function updateCreate(patch: Partial<CreateState>) {
    setCreate((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({
            title: next.title,
            text: next.text,
            category: next.category,
            description: next.description,
          })
        );
      } catch {
        // ignore
      }
      return next;
    });
  }

  function clearDraft() {
    try {
      window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
  }

  function pickCreateFile(file: File) {
    setCreate((prev) =>
      prev
        ? {
            ...prev,
            file,
            title: prev.title.trim() ? prev.title : titleFromFileName(file.name),
            idempotencyKey: crypto.randomUUID(),
          }
        : prev
    );
  }

  async function submitCreate() {
    if (!create) return;
    setBusy(true);
    setError(null);
    try {
      let res: Response;
      if (create.step === "file") {
        if (!create.file) return;
        const prepared = await compressImage(create.file);
        const form = new FormData();
        form.set("file", prepared);
        form.set("title", create.title.trim());
        form.set("category", create.category);
        if (create.description.trim()) form.set("description", create.description.trim());
        res = await trackMutation(
          fetchWithUploadRetry("/api/m/library", {
            method: "POST",
            headers: { "Idempotency-Key": create.idempotencyKey },
            body: form,
          })
        );
      } else {
        res = await mutationFetch("/api/m/library", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": create.idempotencyKey,
          },
          body: JSON.stringify({
            title: create.title.trim(),
            category: create.category,
            description: create.description.trim() || undefined,
            textContent: create.text,
          }),
        });
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data?.item) {
        const item = data.item as MobileLibraryItem;
        setItems((prev) => [item, ...prev.filter((i) => i.id !== item.id)]);
        setNewItemId(item.id);
        setTimeout(() => setNewItemId(null), 1600);
        clearDraft();
        closeCreate();
        showToast({ kind: "saved", item });
      } else {
        setError(data?.error?.message ?? "Couldn't save that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (createFileRef.current) createFileRef.current.value = "";
    }
  }

  // --- Edit ---

  async function openEdit(item: MobileLibraryItem) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/m/library/${item.id}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.item) {
        const detail = data.item as MobileLibraryItemDetail;
        setEdit({
          detail,
          title: detail.title,
          category: detail.category,
          description: detail.description ?? "",
          showDescription: Boolean(detail.description),
          text: detail.textPlain ?? "",
        });
      } else {
        setError(data?.error?.message ?? "Couldn't open that. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitEdit() {
    if (!edit) return;
    const { detail } = edit;
    const body: Record<string, unknown> = {};
    if (edit.title.trim() && edit.title.trim() !== detail.title) body.title = edit.title.trim();
    if (edit.category !== detail.category) body.category = edit.category;
    if (edit.description.trim() !== (detail.description ?? "")) {
      body.description = edit.description.trim() || null;
    }
    if (detail.type === "text" && detail.textEditable && edit.text !== (detail.textPlain ?? "")) {
      body.textContent = edit.text;
    }
    if (Object.keys(body).length === 0) {
      closeEdit();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await mutationFetch(`/api/m/library/${detail.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.item) {
        const updated = data.item as MobileLibraryItemDetail;
        setItems((prev) =>
          prev.map((i) =>
            i.id === updated.id
              ? { ...updated, usageCount: i.usageCount, portalIds: i.portalIds }
              : i
          )
        );
        closeEdit();
      } else {
        setError(data?.error?.message ?? "Couldn't save. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function replaceFile(file: File) {
    if (!edit) return;
    setBusy(true);
    setError(null);
    try {
      const prepared = await compressImage(file);
      const form = new FormData();
      form.set("file", prepared);
      const res = await trackMutation(
        fetchWithUploadRetry(`/api/m/library/${edit.detail.id}/file`, {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: form,
        })
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data?.item) {
        const updated = data.item as MobileLibraryItemDetail;
        setEdit((prev) => (prev ? { ...prev, detail: updated } : prev));
        setItems((prev) =>
          prev.map((i) => (i.id === updated.id ? { ...i, filePath: updated.filePath } : i))
        );
        showToast({ kind: "message", text: "File replaced." });
      } else {
        setError(data?.error?.message ?? "Couldn't replace the file. Your old file is still there.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (replaceFileRef.current) replaceFileRef.current.value = "";
    }
  }

  // --- Delete / undo ---

  function requestDelete(item: MobileLibraryItem) {
    if (item.usageCount > 0) {
      setConfirmDelete(item);
    } else {
      void doDelete(item);
    }
  }

  async function doDelete(item: MobileLibraryItem) {
    setConfirmDelete(null);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    if (edit?.detail.id === item.id) closeEdit();
    try {
      const res = await mutationFetch(`/api/m/library/${item.id}`, {
        method: "DELETE",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) {
        showToast({ kind: "undo-delete", item });
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Couldn't remove it. Try again.");
        void refetch();
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      void refetch();
    }
  }

  async function undoDelete(item: MobileLibraryItem) {
    setToast(null);
    try {
      const res = await mutationFetch(`/api/m/library/${item.id}/restore`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (res.ok) void refetch();
      else setError("That can no longer be brought back.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  }

  // --- Add to a trip ---

  async function attachToTrip(item: MobileLibraryItem, portal: PortalPick) {
    setBusy(true);
    setError(null);
    try {
      const res = await mutationFetch(`/api/m/portals/${portal.id}/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ contentLibraryId: item.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setItems((prev) =>
          prev.map((i) =>
            i.id === item.id && !i.portalIds.includes(portal.id)
              ? { ...i, portalIds: [...i.portalIds, portal.id], usageCount: i.usageCount + 1 }
              : i
          )
        );
        setTripPicker((prev) =>
          prev && prev.id === item.id && !prev.portalIds.includes(portal.id)
            ? { ...prev, portalIds: [...prev.portalIds, portal.id], usageCount: prev.usageCount + 1 }
            : prev
        );
        showToast({
          kind: "message",
          text: data?.alreadyAttached ? `Already on ${portal.name}.` : `Added to ${portal.name}.`,
        });
      } else {
        setError(data?.error?.message ?? "Couldn't add it. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // --- List filtering (progressive disclosure) ---

  const presentCategories = useMemo(
    () => CATEGORIES.filter((c) => items.some((i) => i.category === c)),
    [items]
  );
  const showChips = items.length >= 6 && presentCategories.length > 1;
  const showSearch = items.length >= 8;

  const visible = items.filter((i) => {
    if (activeCategory !== "all" && i.category !== activeCategory) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      i.title.toLowerCase().includes(q) ||
      (i.description ?? "").toLowerCase().includes(q)
    );
  });

  const errorBox = error && (
    <p className="rounded-ui bg-ui-danger-bg border border-ui-danger/20 text-ui-danger text-ui-secondary px-3 py-2 mb-3">
      {error}
    </p>
  );

  return (
    <div>
      <button
        type="button"
        onClick={() => openCreate()}
        className={`w-full py-3 mb-4 ${PRIMARY_BTN}`}
      >
        <span className="inline-flex items-center justify-center gap-2"><Icon icon={Plus} size={18} /> Add a guide or file</span>
      </button>

      {error && !create && !edit && !tripPicker && errorBox}

      {showSearch && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search saved items…"
          className={`${INPUT} mb-3`}
        />
      )}

      {showChips && (
        <div className="flex gap-2 mb-3 overflow-x-auto pb-1" role="group" aria-label="Filter by kind">
          {(["all", ...presentCategories] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={activeCategory === c}
              onClick={() => setActiveCategory(c)}
              className={`shrink-0 rounded-full px-3 min-h-11 font-sans text-ui-secondary font-medium transition duration-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                activeCategory === c
                  ? "bg-primary text-[var(--color-on-primary)]"
                  : "border border-ui-border-strong bg-surface text-ui-text"
              }`}
            >
              {c === "all" ? "All" : CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      )}

      {items.length === 0 && (
        <EmptyState
          icon={FolderOpen}
          title="Nothing saved yet."
          body="Save a guide, checklist or file once, then drop it onto any trip."
          action={
            <button type="button" onClick={() => openCreate()} className={`px-4 py-2 ${PRIMARY_BTN}`}>
              Add your first one
            </button>
          }
        />
      )}

      {items.length > 0 && visible.length === 0 && (
        <EmptyState
          icon={FolderOpen}
          title="No matching items"
          body="Try a different search, or show everything."
          action={
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveCategory("all");
              }}
              className={`px-4 py-2 ${SECONDARY_BTN}`}
            >
              Show all
            </button>
          }
        />
      )}

      {visible.length > 0 && (
        <ListGroup aria-label="Saved guides and files">
          {visible.map((item) => (
            <ListRow
              key={item.id}
              title={item.title}
              subtitle={usageLine(item)}
              leading={
                <IconBadge
                  icon={TYPE_ICON[item.type as keyof typeof TYPE_ICON] ?? FileText}
                  tone="stone"
                />
              }
              chevron
              onPress={() => void openEdit(item)}
              className={item.id === newItemId ? "animate-new-item" : ""}
            />
          ))}
        </ListGroup>
      )}

      {/* Create sheet */}
      {create && (
        <Sheet
          title="Add to saved guides & files"
          trailing={<IconButton icon={X} label="Close" onClick={closeCreate} className="-mr-2" />}
          footer={
            create.step !== "choose" ? (
              <button
                type="button"
                disabled={
                  busy ||
                  !create.title.trim() ||
                  (create.step === "file" && !create.file) ||
                  (create.step === "text" && !create.text.trim())
                }
                onClick={() => void submitCreate()}
                className={CTA_PRIMARY}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            ) : undefined
          }
        >
          {errorBox}

            {create.step === "choose" && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => updateCreate({ step: "file" })}
                  className={`flex items-center justify-center gap-2 py-4 ${PRIMARY_BTN}`}
                >
                  <Icon icon={Upload} size={18} /> Upload a file
                </button>
                <button
                  type="button"
                  onClick={() => updateCreate({ step: "text" })}
                  className={`flex items-center justify-center gap-2 py-4 ${SECONDARY_BTN}`}
                >
                  <Icon icon={PenLine} size={18} /> Write it here
                </button>
                <p className="text-ui-secondary text-ui-muted text-center mt-1">
                  PDFs and photos, or a note you write now.
                </p>
              </div>
            )}

            {create.step !== "choose" && (
              <>
                {create.step === "file" &&
                  (create.file ? (
                    <p className="flex items-center gap-2 font-sans text-ui-secondary text-ui-muted mb-3 truncate">
                      <Icon icon={Paperclip} size={16} className="shrink-0" />
                      {create.file.name}
                      <button
                        type="button"
                        onClick={() => createFileRef.current?.click()}
                        className="ml-auto shrink-0 font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Change
                      </button>
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => createFileRef.current?.click()}
                      className={`w-full flex items-center justify-center gap-2 py-4 mb-3 ${SECONDARY_BTN}`}
                    >
                      <Icon icon={Upload} size={18} /> Choose a PDF or photo
                    </button>
                  ))}
                <input
                  ref={createFileRef}
                  type="file"
                  accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) pickCreateFile(f);
                  }}
                />

                <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="lib-title">
                  Title
                </label>
                <input
                  id="lib-title"
                  type="text"
                  value={create.title}
                  placeholder={create.step === "file" ? "Name this" : "e.g. Cancun packing list"}
                  onChange={(e) => updateCreate({ title: e.target.value })}
                  className={`${INPUT} mb-3`}
                />

                <CategoryChips
                  label="Kind"
                  value={create.category}
                  onChange={(c) => updateCreate({ category: c })}
                />

                {create.step === "text" && (
                  <>
                    <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="lib-text">
                      Your note
                    </label>
                    <textarea
                      id="lib-text"
                      value={create.text}
                      onChange={(e) => updateCreate({ text: e.target.value })}
                      rows={8}
                      placeholder="Write it the way you'd tell a traveller…"
                      className={`${INPUT} mb-3`}
                    />
                  </>
                )}

                {create.showDescription ? (
                  <>
                    <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="lib-desc">
                      Note (optional)
                    </label>
                    <textarea
                      id="lib-desc"
                      value={create.description}
                      onChange={(e) => updateCreate({ description: e.target.value })}
                      rows={2}
                      className={`${INPUT} mb-3`}
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => updateCreate({ showDescription: true })}
                    className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] mb-3 min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Icon icon={Plus} size={16} /> Add a note (optional)
                  </button>
                )}

              </>
            )}
        </Sheet>
      )}

      {/* Edit sheet */}
      {edit && (
        <Sheet
          title={edit.detail.title}
          trailing={<IconButton icon={X} label="Close" onClick={closeEdit} className="-mr-2" />}
          footer={
            <div className="space-y-2">
              <button
                type="button"
                disabled={busy || !edit.title.trim()}
                onClick={() => void submitEdit()}
                className={CTA_PRIMARY}
              >
                {busy ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const item = items.find((i) => i.id === edit.detail.id) ?? edit.detail;
                  // State-only close: closeEdit() would history.back() and the
                  // pending popstate would instantly close the picker below.
                  setEdit(null);
                  setTripPicker(item);
                }}
                className={CTA_SECONDARY}
              >
                Add to a trip
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const item = items.find((i) => i.id === edit.detail.id) ?? edit.detail;
                  requestDelete(item);
                }}
                className={CTA_DANGER}
              >
                Delete
              </button>
            </div>
          }
        >
          {errorBox}

            <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="edit-title">
              Title
            </label>
            <input
              id="edit-title"
              type="text"
              value={edit.title}
              onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              className={`${INPUT} mb-3`}
            />

            <CategoryChips
              label="Kind"
              value={edit.category}
              onChange={(c) => setEdit({ ...edit, category: c })}
            />

            {edit.detail.type === "text" &&
              (edit.detail.textEditable ? (
                <>
                  <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="edit-text">
                    Your note
                  </label>
                  <textarea
                    id="edit-text"
                    value={edit.text}
                    onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                    rows={8}
                    className={`${INPUT} mb-3`}
                  />
                </>
              ) : (
                <>
                  <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">Your note</p>
                  <div
                    className="prose prose-sm max-w-none rounded-ui border border-ui-border bg-surface px-3 py-2 mb-1 text-ui-text"
                    dangerouslySetInnerHTML={{
                      __html: DOMPurify.sanitize(edit.detail.textContent ?? "", PURIFY_CONFIG),
                    }}
                  />
                  <p className="text-ui-secondary text-ui-muted mb-3">
                    This one has formatting. Edit the text on the computer to keep it.
                  </p>
                </>
              ))}

            {(edit.detail.type === "pdf" || edit.detail.type === "image") && (
              <>
                <p className="font-sans text-ui-secondary font-medium text-ui-text mb-1">File</p>
                <p className="flex items-center gap-2 font-sans text-ui-secondary text-ui-muted mb-3 truncate">
                  <Icon icon={Paperclip} size={16} className="shrink-0" />
                  {edit.detail.filePath?.split("/").pop() ?? "Saved file"}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => replaceFileRef.current?.click()}
                    className="ml-auto shrink-0 font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                  >
                    Replace file
                  </button>
                </p>
                <input
                  ref={replaceFileRef}
                  type="file"
                  accept={edit.detail.type === "pdf" ? "application/pdf,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "image/*"}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void replaceFile(f);
                  }}
                />
              </>
            )}

            {edit.showDescription ? (
              <>
                <label className="block font-sans text-ui-secondary font-medium text-ui-text mb-1" htmlFor="edit-desc">
                  Note (optional)
                </label>
                <textarea
                  id="edit-desc"
                  value={edit.description}
                  onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                  rows={2}
                  className={`${INPUT} mb-3`}
                />
              </>
            ) : (
              <button
                type="button"
                onClick={() => setEdit({ ...edit, showDescription: true })}
                className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] mb-3 min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon icon={Plus} size={16} /> Add a note (optional)
              </button>
            )}

            <p className="text-ui-secondary text-ui-muted mb-3">
              {edit.detail.usageCount > 0
                ? `On ${edit.detail.usageCount} trip${edit.detail.usageCount === 1 ? "" : "s"}.`
                : "Not on any trip yet."}
            </p>

        </Sheet>
      )}

      {/* Delete confirm (only when the item is on trips) */}
      {confirmDelete && (
        <Sheet
          title="Remove from saved items?"
          trailing={
            <IconButton icon={X} label="Close" onClick={() => setConfirmDelete(null)} className="-mr-2" />
          }
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void doDelete(confirmDelete)}
                className={`${CTA_DANGER_SOLID} flex-1`}
              >
                Remove it
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className={`${CTA_SECONDARY} flex-1`}
              >
                Keep it
              </button>
            </div>
          }
        >
          <p className="text-ui-secondary text-ui-text">
            This is on {confirmDelete.usageCount} trip
            {confirmDelete.usageCount === 1 ? "" : "s"}. Removing it takes it off
            those trips too.
          </p>
        </Sheet>
      )}

      {/* Trip picker sheet */}
      {tripPicker && (
        <Sheet
          title={`Add “${tripPicker.title}” to a trip`}
          trailing={<IconButton icon={X} label="Close" onClick={closeTripPicker} className="-mr-2" />}
          footer={
            <button type="button" onClick={closeTripPicker} className={CTA_SECONDARY}>
              Done
            </button>
          }
        >
          {errorBox}
            {portals.length === 0 && (
              <EmptyState
                size="sm"
                icon={Luggage}
                tone="amber"
                title="No trips yet"
                body="Create a portal first, then add this to it."
              />
            )}
            {portals.map((portal) => {
              const already = tripPicker.portalIds.includes(portal.id);
              return (
                <div
                  key={portal.id}
                  className="flex items-center gap-3 rounded-ui-lg border border-ui-border p-3 mb-2 shadow-card"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-sans text-ui-secondary font-medium text-ui-text truncate">{portal.name}</p>
                    {(portal.departureDate || portal.returnDate) && (
                      <p className="text-ui-caption text-ui-muted mt-1">
                        {portal.departureDate ?? "—"} to {portal.returnDate ?? "—"}
                      </p>
                    )}
                  </div>
                  {already ? (
                    <span className="flex items-center gap-1 font-sans text-ui-secondary font-medium text-[var(--color-primary-text)]">
                      <Icon icon={Check} size={16} /> Already on this trip
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void attachToTrip(tripPicker, portal)}
                      className={`px-3 py-2 ${PRIMARY_BTN}`}
                    >
                      Add
                    </button>
                  )}
                </div>
              );
            })}
        </Sheet>
      )}

      {/* Toasts */}
      {toast && (
        <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
          <div className="rounded-ui-lg bg-ui-text text-white px-4 py-3 flex items-center justify-between shadow-raise font-sans">
            <span className="text-ui-secondary truncate">
              {toast.kind === "undo-delete" && `Removed “${toast.item.title}”`}
              {toast.kind === "saved" && `Saved “${toast.item.title}”`}
              {toast.kind === "message" && toast.text}
            </span>
            {toast.kind === "undo-delete" && (
              <button
                type="button"
                onClick={() => void undoDelete(toast.item)}
                className="text-ui-secondary font-semibold text-white underline px-2 shrink-0 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Undo
              </button>
            )}
            {toast.kind === "saved" && (
              <button
                type="button"
                onClick={() => {
                  setToast(null);
                  setTripPicker(toast.item);
                }}
                className="text-ui-secondary font-semibold text-white underline px-2 shrink-0 min-h-11 inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Add to a trip
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
