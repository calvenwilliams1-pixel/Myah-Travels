import React from "react";
import type { BlockData, Template } from "@/types/blocks";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import PostSocialLinks from "@/components/feed/PostSocialLinks";
import { isBlockEmpty } from "@/lib/blocks/validate";

/**
 * The article body of a phone post preview — shared by the
 * /m/posts/[id]/preview route (saved state, from the posts list)
 * and the in-editor preview overlay (live unsaved state). No hooks:
 * renders identically on server and client.
 */
export default function PostPreviewFrame({
  title,
  dateString,
  blocks,
  template,
  instagramUrl,
  youtubeUrl,
}: {
  title: string;
  dateString: string | null;
  blocks: BlockData[] | null;
  template: Template | null;
  instagramUrl?: string | null;
  youtubeUrl?: string | null;
}) {
  const hasTitle = title.trim().length > 0;
  const hasContent =
    blocks?.some((b) => b.type !== "title" && !isBlockEmpty(b)) ?? false;
  const nothingYet = !hasTitle && !hasContent && blocks !== null;
  return (
    <article className="bg-surface border border-ui-border rounded-ui px-4 py-6">
      <h1 className="text-2xl font-semibold mb-2">{hasTitle ? title : "Untitled"}</h1>
      <p className="text-sm text-ui-muted mb-6">
        {dateString ? new Date(dateString).toLocaleDateString() : ""}
      </p>
      {nothingYet ? (
        <p className="text-ui-muted">
          Nothing to preview yet. Add a title or some writing first.
        </p>
      ) : blocks && template ? (
        <PostRenderer blocks={blocks} template={template} isPreview={false} postTitle={title} />
      ) : (
        <p className="text-ui-muted italic">Content unavailable.</p>
      )}
      <PostSocialLinks instagramUrl={instagramUrl} youtubeUrl={youtubeUrl} />
    </article>
  );
}
