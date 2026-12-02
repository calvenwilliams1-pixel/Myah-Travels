import React from "react";
import { ListGroup } from "@/components/ui/ListGroup";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { BackLink } from "@/components/ui/BackLink";
import { MessageSquareText } from "lucide-react";
import { listWordingForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/**
 * Words clients read (parity fix slice G): the wording registry
 * grouped the way the desktop studio groups it. Each row shows
 * the words clients see now; tap to edit or reset to standard.
 */
export default async function MobileWordingPage() {
  const { groups, entries } = await listWordingForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Words clients read
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        The words in the email clients get, on the page they land on, and in
        the messages they see if a link runs out.
      </p>
      <div className="space-y-6">
        {groups.map((group) => {
          const groupEntries = entries.filter((e) => e.group === group.id);
          if (groupEntries.length === 0) return null;
          return (
            <div key={group.id}>
              <h2 className="text-ui-secondary font-semibold text-ui-text mb-1">
                {group.title}
              </h2>
              <p className="text-ui-secondary text-ui-muted mb-2">{group.intro}</p>
              <ListGroup aria-label={group.title}>
                {groupEntries.map((entry) => (
                  <SettingsRow
                    key={entry.key}
                    href={`/m/settings/wording/${entry.key}`}
                    icon={MessageSquareText}
                    title={entry.label}
                    value={entry.hasOverride ? `Your words: ${entry.value}` : entry.value}
                  />
                ))}
              </ListGroup>
            </div>
          );
        })}
      </div>
    </div>
  );
}
