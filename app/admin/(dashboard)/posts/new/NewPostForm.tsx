"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import BlockEditor from "@/components/editor/blocks/BlockEditor";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card } from "@/components/ui/Card";
import { createPostAction } from "../actions";
import TagInput from "@/components/editor/TagInput";
import {
  isoToZonedInputValue,
  zonedInputValueToIso,
} from "@/lib/client/datetime-local";
import type { Template } from "@/types/blocks";

type PostStatus = "draft" | "published" | "hidden" | "scheduled";

type SaveTemplateFn = (
  template: Template,
  mode: "create" | "update"
) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;

interface NewPostFormProps {
  templates: Template[];
  onSaveAsTemplate?: SaveTemplateFn;
}

export default function NewPostForm({ templates, onSaveAsTemplate }: NewPostFormProps) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [status, setStatus] = useState<PostStatus>("draft");
  const [scheduledInput, setScheduledInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);

  async function handleSave(formData: FormData) {
    if (!title.trim()) {
      setError("Title is required");
      return;
    }

    if (status === "scheduled") {
      const iso = zonedInputValueToIso(scheduledInput);
      if (!iso) {
        setError("Pick a date and time for the scheduled post.");
        return;
      }
      formData.append("scheduledAt", iso);
    }

    formData.append("content", content);
    formData.append("tagNames", JSON.stringify(tags));

    setIsSaving(true);
    setError(null);

    const result = await createPostAction(formData);

    if (result.error) {
      setError(result.error);
      setIsSaving(false);
      return;
    }

    if (result.postId) {
      router.push(`/admin/posts/${result.postId}`);
    }
  }

  return (
    <form action={handleSave} className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">New Post</h2>
        <div className="flex gap-3">
          <Button variant="ghost" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSaving}>
            {status === "published"
              ? "Publish"
              : status === "scheduled"
                ? "Schedule"
                : "Save Draft"}
          </Button>
        </div>
      </div>

      {error && <p className="text-red-600">{error}</p>}

      <Card>
        <Input
          label="Title"
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Post title"
        />
      </Card>

      <Card>
        <Input
          label="Excerpt (optional)"
          name="excerpt"
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
          placeholder="Short summary"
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
          onChange={(blocks, templateId) => setContent(JSON.stringify({ blocks, templateId }))}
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
            </p>
          </div>
        )}
      </Card>
    </form>
  );
}
