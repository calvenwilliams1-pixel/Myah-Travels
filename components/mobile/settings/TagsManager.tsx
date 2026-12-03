"use client";

/**
 * Tag management on the phone (parity fix slice G): the desktop
 * tags table as phone cards — rename, merge (with a confirm),
 * aliases, favourite star, delete. Same libs underneath, so a
 * merge here is the same merge on the computer.
 */

import React, { useState } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { depthMutation } from "./depth-client";
import { ErrorBanner } from "./SettingsBanners";

export interface MobileTagView {
  id: number;
  name: string;
  slug: string;
  isFavourite: boolean;
  usageCount: number;
  photoCount: number;
  isAliasOf: { id: number; name: string; slug: string } | null;
  aliasesOf: { id: number; name: string; slug: string }[];
}

export function TagsManager({ initialTags }: { initialTags: MobileTagView[] }) {
  const { showToast } = useToast();
  const [tags, setTags] = useState(initialTags);
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [mergeConfirm, setMergeConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [aliasPick, setAliasPick] = useState("");

  const open = tags.find((t) => t.id === openId) ?? null;

  async function run(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError(null);
    const outcome = await depthMutation("/api/m/tags", "POST", body);
    setBusy(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      return false;
    }
    if (Array.isArray(outcome.data.tags)) {
      setTags(outcome.data.tags as MobileTagView[]);
    }
    showToast(done, { variant: "success" });
    return true;
  }

  function openTag(tag: MobileTagView) {
    setOpenId(tag.id);
    setRenameValue(tag.name);
    setMergeTarget("");
    setMergeConfirm(false);
    setDeleteConfirm(false);
    setAliasPick("");
    setError(null);
  }

  if (tags.length === 0) {
    return (
      <EmptyState
        icon={Star}
        title="No tags yet"
        body="Tags appear here once posts use them."
      />
    );
  }

  const aliasCandidates = open
    ? tags.filter((t) => {
        if (t.id === open.id) return false;
        if (t.isAliasOf) return false;
        if (t.aliasesOf.length > 0) return false;
        return true;
      })
    : [];

  return (
    <div>
      {error && !open && <ErrorBanner message={error} />}
      <div className="space-y-3">
        {tags.map((tag) => (
          <button
            key={tag.id}
            type="button"
            onClick={() => openTag(tag)}
            className="w-full text-left rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3 min-h-11"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-ui-body font-semibold text-ui-text min-w-0 break-words [overflow-wrap:anywhere]">
                #{tag.name}
                {tag.isFavourite && (
                  <Star className="inline ml-1 h-4 w-4 text-ui-accent" aria-label="Favourite" />
                )}
              </span>
              <span className="text-ui-caption text-ui-muted shrink-0 whitespace-nowrap">
                {tag.usageCount} {tag.usageCount === 1 ? "use" : "uses"}
                {tag.photoCount > 0 &&
                  ` · ${tag.photoCount} ${tag.photoCount === 1 ? "photo" : "photos"}`}
              </span>
            </div>
            {tag.isAliasOf && (
              <p className="text-ui-secondary text-ui-muted mt-1 break-words [overflow-wrap:anywhere]">
                Alias of #{tag.isAliasOf.name}
              </p>
            )}
            {tag.aliasesOf.length > 0 && (
              <p className="text-ui-secondary text-ui-muted mt-1 break-words [overflow-wrap:anywhere]">
                Aliases: {tag.aliasesOf.map((a) => `#${a.name}`).join(", ")}
              </p>
            )}
          </button>
        ))}
      </div>

      {open && (
        <Sheet title={`#${open.name}`} onClose={() => setOpenId(null)} tall>
          <div className="space-y-6 pb-6">
            {error && <ErrorBanner message={error} />}

            <div>
              <label htmlFor="tag-rename" className="text-ui-secondary font-semibold text-ui-text">
                Rename
              </label>
              <div className="flex gap-2 mt-2">
                <input
                  id="tag-rename"
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  autoComplete="off"
                  className={`${INPUT_CLASSES} flex-1 min-w-0`}
                />
                <Button
                  disabled={busy || renameValue.trim() === "" || renameValue.trim() === open.name}
                  onClick={() =>
                    void run(
                      { action: "rename", tagId: open.id, newName: renameValue.trim() },
                      "Tag renamed."
                    )
                  }
                  className="min-h-11 shrink-0"
                >
                  Save
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-ui-secondary text-ui-text">Favourite</span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run({ action: "toggleFavourite", tagId: open.id }, "Saved.")
                }
                className="min-h-11"
              >
                {open.isFavourite ? "Remove star" : "Add star"}
              </Button>
            </div>

            {open.isAliasOf ? (
              <div>
                <p className="text-ui-secondary text-ui-text break-words [overflow-wrap:anywhere]">
                  This tag is an alias of #{open.isAliasOf.name}. Filtering by
                  #{open.name} finds #{open.isAliasOf.name} content.
                </p>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run({ action: "removeAlias", aliasId: open.id }, "Alias removed.")
                  }
                  className="min-h-11 mt-2"
                >
                  Remove alias
                </Button>
              </div>
            ) : (
              <div>
                <p className="text-ui-secondary font-semibold text-ui-text">Aliases</p>
                {open.aliasesOf.length > 0 ? (
                  <div className="space-y-2 mt-2">
                    {open.aliasesOf.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2">
                        <span className="text-ui-secondary text-ui-text min-w-0 break-words [overflow-wrap:anywhere]">#{a.name}</span>
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            void run({ action: "removeAlias", aliasId: a.id }, "Alias removed.")
                          }
                          className="min-h-11 shrink-0"
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-ui-secondary text-ui-muted mt-1 break-words [overflow-wrap:anywhere]">
                    No aliases yet. An alias tag redirects here when filtering.
                  </p>
                )}
                {aliasCandidates.length > 0 && (
                  <div className="flex gap-2 mt-3">
                    <select
                      aria-label="Tag to make an alias"
                      value={aliasPick}
                      onChange={(e) => setAliasPick(e.target.value)}
                      className={`${INPUT_CLASSES} flex-1 min-w-0`}
                    >
                      <option value="">Pick a tag…</option>
                      {aliasCandidates.map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      disabled={busy || aliasPick === ""}
                      onClick={() =>
                        void run(
                          {
                            action: "addAlias",
                            aliasId: Number(aliasPick),
                            canonicalId: open.id,
                          },
                          "Alias added."
                        ).then((ok) => {
                          if (ok) setAliasPick("");
                        })
                      }
                      className="min-h-11 shrink-0"
                    >
                      Add alias
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div>
              <p className="text-ui-secondary font-semibold text-ui-text">Merge into another tag</p>
              <p className="text-ui-secondary text-ui-muted mt-1 break-words [overflow-wrap:anywhere]">
                Everything tagged #{open.name} moves to the other tag, and
                #{open.name} goes away. This cannot be undone.
              </p>
              <div className="flex gap-2 mt-2">
                <select
                  aria-label="Merge into"
                  value={mergeTarget}
                  onChange={(e) => {
                    setMergeTarget(e.target.value);
                    setMergeConfirm(false);
                  }}
                  className={`${INPUT_CLASSES} flex-1 min-w-0`}
                >
                  <option value="">Pick a tag…</option>
                  {tags
                    .filter((t) => t.id !== open.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.name}
                      </option>
                    ))}
                </select>
              </div>
              {mergeTarget !== "" &&
                (mergeConfirm ? (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        {
                          action: "merge",
                          sourceId: open.id,
                          targetId: Number(mergeTarget),
                        },
                        "Tags merged."
                      ).then((ok) => {
                        if (ok) setOpenId(null);
                      })
                    }
                    className="min-h-11 mt-2 w-full break-words [overflow-wrap:anywhere]"
                  >
                    Yes, merge #{open.name} away
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setMergeConfirm(true)}
                    className="min-h-11 mt-2 w-full"
                  >
                    Merge…
                  </Button>
                ))}
            </div>

            <div>
              {deleteConfirm ? (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    void run({ action: "delete", tagId: open.id }, "Tag deleted.").then(
                      (ok) => {
                        if (ok) setOpenId(null);
                      }
                    )
                  }
                  className="min-h-11 w-full break-words [overflow-wrap:anywhere]"
                >
                  Yes, delete #{open.name}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setDeleteConfirm(true)}
                  className="min-h-11 w-full"
                >
                  Delete tag…
                </Button>
              )}
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}
