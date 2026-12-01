import React from "react";
import { notFound } from "next/navigation";
import { getPostForMobile } from "@/lib/mobile-api/posts";
import { MobileApiError } from "@/lib/mobile-api";
import { parsePostContent } from "@/lib/blocks/parse-post-content";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import MobilePostEditor from "@/components/mobile/MobilePostEditor";

export const dynamic = "force-dynamic";

export default async function MobilePostEditPage({
  params,
}: {
  params: { id: string };
}) {
  let detail;
  try {
    detail = await getPostForMobile(Number(params.id));
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) notFound();
    throw err;
  }

  // Guard view (desktop-layout or unstable doc): render the post the
  // way the public site does, read-only, under the editor chrome.
  let readOnlyContent: React.ReactNode = undefined;
  if (!detail.editable) {
    const parsed = await parsePostContent(detail.post.content);
    readOnlyContent = parsed ? (
      <PostRenderer blocks={parsed.blocks} template={parsed.template} isPreview={false} />
    ) : (
      <p className="p-4 text-ui-muted italic">Content unavailable.</p>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <MobilePostEditor initial={detail} readOnlyContent={readOnlyContent} />
    </div>
  );
}
