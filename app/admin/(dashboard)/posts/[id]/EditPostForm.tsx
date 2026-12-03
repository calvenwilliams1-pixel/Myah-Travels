"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import BlockEditor from "@/components/editor/blocks/BlockEditor";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card } from "@/components/ui/Card";
import { getPostAction, updatePostAction, getPostTagsAction } from "../actions";
import TagInput from "@/components/editor/TagInput";
import type { Template, BlockData } from "@/types/blocks";
import {
  missingRequiredSections,
  requiredSectionsOf,
  snapshotFromContent,
  validateRequiredBlocks,
  type RequiredSection,
} from "@/lib/blocks/validate";
import { writeDraft, readDraft, clearDraft } from "@/lib/drafts";
import {
  isoToZonedInputValue,
  zonedInputValueToIso,
} from "@/lib/client/datetime-local";

type PostStatus = "draft" | "published" | "hidden" | "scheduled";

type SaveTemplateFn = (
  template: Template,
  mode: "create" | "update"
) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;

interface EditPostFormProps {
  postId: number;
  templates: Template[];
  onSaveAsTemplate?: SaveTemplateFn;
}

interface BlockContentShape {
  blocks: BlockData[];
  templateId: string;
  /** Required-section snapshot stored in the content (R6); null = none. */
  requiredSections: RequiredSection[] | null;
}

interface PostSnapshot {
  title: string;
  content: string;
  excerpt: string;
  status: PostStatus;
  tags: string[];
  instagramUrl: string;
  youtubeUrl: string;
  /** datetime-local value (Toronto wall time) when scheduled. */
  scheduledAt?: string;
}

function parseContent(raw: string): BlockContentShape {
  if (!raw || !raw.trim()) {
    return { blocks: [], templateId: "story", requiredSections: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.blocks)) {
      return {
        blocks: parsed.blocks,
        templateId: parsed.templateId ?? "story",
        requiredSections: snapshotFromContent(raw),
      };
    }
  } catch {
    // Not JSON — legacy TipTap content or plain text. Start fresh.
  }
  return { blocks: [], templateId: "story", requiredSections: null };
}

export default function EditPostForm({ postId, templates, onSaveAsTemplate }: EditPostFormProps) {
  const router = useRouter();

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [blocks, setBlocks] = useState<BlockData[]>([]);
  const [templateId, setTemplateId] = useState("story");
  // Publishability snapshot from the loaded post (R6). The server
  // carries it forward on save; the client only mirrors it for
  // the publish check so the two never disagree.
  const [requiredSections, setRequiredSections] =
    useState<RequiredSection[] | null>(null);
  const [excerpt, setExcerpt] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [status, setStatus] = useState<PostStatus>("draft");
  const [scheduledInput, setScheduledInput] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);

  // Autosave state (added 2026-11-22: the post editor previously had no
  // autosave at all — a crash before Save lost the writing).
  const [isDirty, setIsDirty] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<PostSnapshot | null>(null);
  // Optimistic-concurrency token (blocks-editable plan, 2026-11-30):
  // the revision this editor loaded; every save sends it so a phone
  // edit in between is never silently overwritten.
  const revisionRef = useRef<number | undefined>(undefined);
  const conflictRef = useRef(false);
  const snapshotRef = useRef<string>("");
  const loadedRef = useRef(false);
  const draftKey = `post:${postId}:edit`;

  const currentSnapshot = (): PostSnapshot => ({
    title,
    content,
    excerpt,
    status,
    tags,
    instagramUrl,
    youtubeUrl,
    scheduledAt: scheduledInput,
  });

  useEffect(() => {
    async function loadPost() {
      try {
        const post = await getPostAction(postId);
        if (post) {
          setTitle(post.title);
          revisionRef.current = post.revision;
          const shape = parseContent(post.content);
          setBlocks(shape.blocks);
          setTemplateId(shape.templateId);
          setRequiredSections(shape.requiredSections);
          setContent(post.content);
          setExcerpt(post.excerpt || "");
          setInstagramUrl(post.instagramUrl || "");
          setYoutubeUrl(post.youtubeUrl || "");
          const postTags = await getPostTagsAction(postId);
          setTags(postTags);
          let loadedStatus: PostStatus = "draft";
          if (
            post.status === "draft" ||
            post.status === "published" ||
            post.status === "hidden" ||
            post.status === "scheduled"
          ) {
            loadedStatus = post.status;
            setStatus(post.status);
          }
          const loadedScheduledInput = post.scheduledAt
            ? isoToZonedInputValue(post.scheduledAt)
            : "";
          setScheduledInput(loadedScheduledInput);
          const loadedSnapshot: PostSnapshot = {
            title: post.title,
            content: post.content,
            excerpt: post.excerpt || "",
            status: loadedStatus,
            tags: postTags,
            instagramUrl: post.instagramUrl || "",
            youtubeUrl: post.youtubeUrl || "",
            scheduledAt: loadedScheduledInput,
          };
          snapshotRef.current = JSON.stringify(loadedSnapshot);
          loadedRef.current = true;

          // Offer any browser draft that never made it to the server.
          const draft = readDraft<PostSnapshot>(draftKey);
          if (draft && JSON.stringify(draft) !== snapshotRef.current) {
            setPendingDraft(draft);
          }
        }
      } catch (err) {
        console.error("Failed to load post:", err);
        setError("Failed to load post");
      }
      setIsLoading(false);
    }
    loadPost();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  async function performSave(automatic: boolean): Promise<boolean> {
    if (!title.trim()) {
      if (!automatic) setError("Title is required");
      return false;
    }

    // Publish validation: all required blocks must be present and
    // non-empty — against the post's snapshot when it has one
    // (R6), else the current template (legacy posts). Mirrors the
    // server check in updatePostAction.
    if (status === "published" || status === "scheduled") {
      const currentTemplate = templates.find((t) => t.id === templateId) ?? null;
      const missing = requiredSections
        ? missingRequiredSections(blocks, requiredSections)
        : validateRequiredBlocks(blocks, currentTemplate);
      if (missing.length > 0) {
        if (automatic) {
          setSaveNote(
            "Autosave paused — a published post needs its required blocks filled in."
          );
        } else {
          setError(
            `Cannot publish — required blocks are empty: ${missing.join(", ")}`
          );
        }
        return false;
      }
    }

    // Scheduling (parity slice B): the input holds Toronto wall
    // time; the server stores the ISO instant.
    let scheduledIso: string | null = null;
    if (status === "scheduled") {
      scheduledIso = zonedInputValueToIso(scheduledInput);
      if (!scheduledIso) {
        if (automatic) {
          setSaveNote("Autosave paused — pick a date and time for the scheduled post.");
        } else {
          setError("Pick a date and time for the scheduled post.");
        }
        return false;
      }
    }

    try {
      if (!automatic) setIsSaving(true);
      if (!automatic) setError(null);

      const result = await updatePostAction(postId, {
        title,
        content,
        excerpt,
        status,
        tagNames: tags,
        instagramUrl,
        youtubeUrl,
        scheduledAt: scheduledIso,
        expectedRevision: revisionRef.current,
      });

      if (result.error) {
        if (result.conflict) {
          // Changed elsewhere: stop autosaving so we don't hammer
          // the server or overwrite; the banner tells her to reload.
          conflictRef.current = true;
          setError(result.error);
          setSaveNote("Changed on another device — reload to continue.");
        } else if (automatic) {
          setSaveNote("Autosave failed — your work is kept in this browser.");
        } else {
          setError(result.error);
        }
        return false;
      }

      if (typeof result.revision === "number") {
        revisionRef.current = result.revision;
      }

      snapshotRef.current = JSON.stringify(currentSnapshot());
      clearDraft(draftKey);
      setIsDirty(false);
      setSaveNote(
        `All changes saved · ${new Date().toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        })}`
      );
      return true;
    } catch (err) {
      console.error("Failed to save post:", err);
      if (automatic) {
        setSaveNote("Autosave failed — your work is kept in this browser.");
      } else {
        setError("Failed to save post");
      }
      return false;
    } finally {
      if (!automatic) setIsSaving(false);
    }
  }

  async function handleSave() {
    const ok = await performSave(false);
    if (ok) router.refresh();
  }

  // Track dirtiness, keep a browser draft of unsaved work, and autosave
  // 2 seconds after edits stop.
  useEffect(() => {
    if (!loadedRef.current || isLoading) return;
    const snapshot = JSON.stringify(currentSnapshot());
    if (snapshot === snapshotRef.current) {
      setIsDirty(false);
      return;
    }
    setIsDirty(true);
    writeDraft(draftKey, currentSnapshot());
    if (conflictRef.current) return; // changed elsewhere — no autosave
    setSaveNote("Unsaved changes");
    const timer = setTimeout(() => {
      void performSave(true);
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, excerpt, status, tags, instagramUrl, youtubeUrl, scheduledInput, isLoading]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  function restorePendingDraft() {
    if (!pendingDraft) return;
    setTitle(pendingDraft.title);
    const shape = parseContent(pendingDraft.content);
    // A draft that switched templates re-bases the snapshot like
    // the server does; a same-template draft keeps the loaded one.
    if (shape.templateId !== templateId) {
      setRequiredSections(
        requiredSectionsOf(
          templates.find((t) => t.id === shape.templateId) ?? null
        )
      );
    }
    setBlocks(shape.blocks);
    setTemplateId(shape.templateId);
    setContent(pendingDraft.content);
    setExcerpt(pendingDraft.excerpt);
    setStatus(pendingDraft.status);
    setTags(pendingDraft.tags);
    setInstagramUrl(pendingDraft.instagramUrl || "");
    setYoutubeUrl(pendingDraft.youtubeUrl || "");
    setScheduledInput(pendingDraft.scheduledAt || "");
    setPendingDraft(null);
    // The change effect marks it dirty, rewrites the draft, and autosaves.
  }

  function discardPendingDraft() {
    clearDraft(draftKey);
    setPendingDraft(null);
  }

  if (isLoading) {
    return <div className="h-64 bg-gray-50 rounded-lg animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">Edit Post</h2>
        <div className="flex gap-3 items-center">
          {saveNote && (
            <span className="text-sm text-gray-500 hidden sm:inline">{saveNote}</span>
          )}
          <Button
            variant="ghost"
            onClick={() => router.push(`/admin/posts/${postId}/versions`)}
          >
            Earlier versions
          </Button>
          <Button variant="ghost" onClick={() => router.back()}>
            Back
          </Button>
          <Button onClick={handleSave} isLoading={isSaving}>
            Save
          </Button>
        </div>
      </div>

      {pendingDraft && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="font-medium text-amber-900">
            You have unsaved work on this post from an earlier session
          </p>
          <p className="text-sm text-amber-800 mt-1">
            It was typed but never saved to the server. Restore it to pick up
            where you left off.
          </p>
          <div className="flex gap-3 mt-3">
            <Button size="sm" onClick={restorePendingDraft}>
              Restore unsaved work
            </Button>
            <Button size="sm" variant="ghost" onClick={discardPendingDraft}>
              Discard
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-red-600">{error}</p>}

      <Card>
        <Input
          label="Title"
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Card>

      <Card>
        <Input
          label="Excerpt (optional)"
          name="excerpt"
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
        />
      </Card>

      <Card>
        <div className="space-y-4">
          <Input
            label="Instagram post link (optional)"
            name="instagramUrl"
            value={instagramUrl}
            onChange={(e) => setInstagramUrl(e.target.value)}
            placeholder="https://www.instagram.com/p/…"
          />
          <Input
            label="YouTube video link (optional)"
            name="youtubeUrl"
            value={youtubeUrl}
            onChange={(e) => setYoutubeUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…"
          />
          <p className="text-sm text-gray-600">
            If this post has a matching Instagram post or YouTube video, paste
            its link — the video plays right on the post page, and the
            Instagram link appears with it.
          </p>
        </div>
      </Card>

      <Card>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Tags
        </label>
        <TagInput
          selectedTags={tags}
          onAddTag={(tag) => setTags([...tags, tag])}
          onRemoveTag={(tag) => setTags(tags.filter((t) => t !== tag))}
        />
      </Card>

      <Card>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Content
        </label>
        <BlockEditor
          templates={templates}
          onSaveAsTemplate={onSaveAsTemplate}
          initialBlocks={blocks}
          initialTemplateId={templateId}
          onChange={(newBlocks, newTemplateId) => {
            // Explicit template switch (id changed + blocks reset)
            // re-bases the snapshot, mirroring the server merge;
            // save-as-template keeps the blocks, so it keeps the
            // snapshot too (R6).
            if (
              newTemplateId !== templateId &&
              JSON.stringify(newBlocks) !== JSON.stringify(blocks)
            ) {
              setRequiredSections(
                requiredSectionsOf(
                  templates.find((t) => t.id === newTemplateId) ?? null
                )
              );
            }
            setBlocks(newBlocks);
            setTemplateId(newTemplateId);
            setContent(JSON.stringify({ blocks: newBlocks, templateId: newTemplateId }));
          }}
        />
      </Card>

      <Card>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Status
        </label>
        <select
          value={status}
          onChange={(e) => {
            const value = e.target.value;
            if (
              value === "draft" ||
              value === "published" ||
              value === "hidden" ||
              value === "scheduled"
            ) {
              setStatus(value);
            }
          }}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg"
        >
          <option value="draft">Draft</option>
          <option value="published">Published</option>
          <option value="hidden">Hidden</option>
          <option value="scheduled">Scheduled</option>
        </select>
        {status === "scheduled" && (
          <div className="mt-4">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Publish at
            </label>
            <input
              type="datetime-local"
              value={scheduledInput}
              min={isoToZonedInputValue(new Date().toISOString())}
              onChange={(e) => setScheduledInput(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
            <p className="text-sm text-gray-600 mt-2">
              The post goes live on its own at this time (Toronto time).
              Until then it stays a draft you can keep editing.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}
