import React from "react";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/ui/BackLink";
import { WordingEditor } from "@/components/mobile/settings/WordingEditor";
import { listWordingForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/** One wording field (parity fix slice G). */
export default async function MobileWordingFieldPage({
  params,
}: {
  params: { key: string };
}) {
  const { entries } = await listWordingForMobile();
  const entry = entries.find((e) => e.key === params.key);
  if (!entry) notFound();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings/wording">Words clients read</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        {entry.label}
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        {entry.hasOverride ? "These are your words." : "These are the standard words."}
      </p>
      <WordingEditor entry={entry} />
    </div>
  );
}
