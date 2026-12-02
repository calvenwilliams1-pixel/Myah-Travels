import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/ui/BackLink";
import { getPostForMobile } from "@/lib/mobile-api/posts";
import { MobileApiError } from "@/lib/mobile-api";
import {
  getPostVersion,
  listPostVersions,
  type PostVersionSource,
} from "@/lib/posts/versions";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import RestoreVersionButton from "@/components/mobile/RestoreVersionButton";

export const dynamic = "force-dynamic";

/**
 * Earlier versions of a post on the phone (parity fix slice I,
 * 2026-12-01): the same saved snapshots as the computer, newest
 * first, with a read-only preview and a put-it-back button. Putting
 * a version back saves the current words first, so it can be undone.
 */
export default async function MobilePostVersionsPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { v?: string };
}) {
  const postId = Number(params.id);
  let detail;
  try {
    detail = await getPostForMobile(postId);
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) notFound();
    throw err;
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
      const version = await getPostVersion(postId, source, versionId);
      if (version) {
        previewWhen = version.whenLabel;
        const parsed = await parsePostContent(version.content);
        preview = parsed ? (
          <PostRenderer
            blocks={parsed.blocks}
            template={parsed.template}
            isPreview={false}
          />
        ) : (
          <p className="text-ui-secondary text-ui-muted italic">
            Content unavailable.
          </p>
        );
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href={`/m/posts/${postId}`}>Back to post</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Earlier versions
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        “{detail.post.title}” — every time this post was saved, the words
        from before were kept here. Putting a version back saves your
        current words first, so you can undo it.
      </p>

      {preview && (
        <div className="mb-3 rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="font-sans text-ui-row font-semibold text-ui-text">
              Preview — {previewWhen}
            </h2>
            <Link
              href={`/m/posts/${postId}/versions`}
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline shrink-0"
            >
              Close
            </Link>
          </div>
          <div className="border-t border-ui-border pt-3">{preview}</div>
        </div>
      )}

      {versions.length === 0 ? (
        <div className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card">
          <p className="text-ui-secondary text-ui-muted">
            No earlier versions yet. When you change this post and save, the
            old words are kept here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {versions.map((v) => (
            <div
              key={`${v.source}-${v.id}`}
              className="rounded-ui-lg border border-ui-border bg-surface p-4 shadow-card"
            >
              <p className="font-sans text-ui-row font-semibold text-ui-text">
                {v.whenLabel}
              </p>
              <p className="text-ui-secondary text-ui-muted mt-1">
                About {v.wordCount} words
                {v.titleDiffers && <> · Title was “{v.title}”</>}
                {v.isCurrent && <> · What it says now</>}
              </p>
              <div className="mt-3 flex flex-wrap items-start gap-2">
                <Link
                  href={`/m/posts/${postId}/versions?v=${v.source}:${v.id}`}
                  className="inline-flex min-h-11 items-center rounded-ui border border-ui-border bg-surface px-3 py-2 font-sans text-ui-secondary font-medium text-ui-text transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Preview
                </Link>
                {!v.isCurrent && (
                  <RestoreVersionButton
                    postId={postId}
                    source={v.source}
                    versionId={v.id}
                    expectedRevision={detail.post.revision}
                    whenLabel={v.whenLabel}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
