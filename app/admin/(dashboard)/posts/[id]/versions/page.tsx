import React from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { getPostById } from "@/lib/content";
import {
  getPostVersion,
  listPostVersions,
  type PostVersionSource,
} from "@/lib/posts/versions";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import RestoreVersionButton from "./RestoreVersionButton";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Earlier versions | MyCalTravels Admin",
};

/**
 * Earlier versions of a post (parity fix slice I, 2026-12-01):
 * every saved snapshot from both writers, newest first, with a
 * read-only preview and a put-it-back button. Putting a version
 * back saves the current words first, so it can be undone.
 */
export default async function PostVersionsPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { v?: string };
}) {
  const postId = Number(params.id);
  if (Number.isNaN(postId)) {
    return <div className="p-6 text-red-600">Invalid post ID</div>;
  }

  const post = await getPostById(postId);
  if (!post || post.deletedAt) {
    return <div className="p-6 text-red-600">That post is gone.</div>;
  }

  const versions = (await listPostVersions(postId)) ?? [];

  let preview: React.ReactNode = null;
  let previewWhen: string | null = null;
  if (searchParams.v) {
    const [sourceRaw, idRaw] = searchParams.v.split(":");
    const source: PostVersionSource | null =
      sourceRaw === "post_versions" || sourceRaw === "revisions"
        ? sourceRaw
        : null;
    const versionId = Number(idRaw);
    if (source && !Number.isNaN(versionId)) {
      const detail = await getPostVersion(postId, source, versionId);
      if (detail) {
        previewWhen = detail.whenLabel;
        const parsed = await parsePostContent(detail.content);
        preview = parsed ? (
          <PostRenderer
            blocks={parsed.blocks}
            template={parsed.template}
            isPreview={false}
          />
        ) : (
          <p className="text-gray-500 italic">Content unavailable.</p>
        );
      }
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <Link
          href={`/admin/posts/${postId}`}
          className="text-sm font-medium text-primary hover:underline"
        >
          Back to editing
        </Link>
        <h1 className="text-2xl font-semibold mt-2">Earlier versions</h1>
        <p className="text-gray-500 mt-1">
          “{post.title}” — every time this post was saved, the words from
          before were kept here. Putting a version back saves your current
          words first, so you can undo it.
        </p>
      </div>

      {preview && (
        <Card>
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="font-semibold">Preview — {previewWhen}</h2>
            <Link
              href={`/admin/posts/${postId}/versions`}
              className="text-sm font-medium text-primary hover:underline"
            >
              Close preview
            </Link>
          </div>
          <div className="border-t border-gray-100 pt-3">{preview}</div>
        </Card>
      )}

      {versions.length === 0 ? (
        <Card>
          <p className="text-gray-600">
            No earlier versions yet. When you change this post and save, the
            old words are kept here.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {versions.map((v) => (
            <Card key={`${v.source}-${v.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{v.whenLabel}</p>
                  <p className="text-sm text-gray-500 mt-0.5">
                    About {v.wordCount} words
                    {v.titleDiffers && <> · Title was “{v.title}”</>}
                    {v.isCurrent && <> · What it says now</>}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    href={`/admin/posts/${postId}/versions?v=${v.source}:${v.id}`}
                    className="inline-block rounded-lg px-3 py-1.5 text-sm font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
                  >
                    Preview
                  </Link>
                  {!v.isCurrent && (
                    <RestoreVersionButton
                      postId={postId}
                      source={v.source}
                      versionId={v.id}
                      expectedRevision={post.revision}
                      whenLabel={v.whenLabel}
                    />
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
