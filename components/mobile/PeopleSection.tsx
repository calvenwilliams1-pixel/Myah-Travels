"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import MemberCard, { type MemberCardData } from "./MemberCard";
import AddTravellerSheet from "./AddTravellerSheet";
import { Plus } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { SectionHeader } from "@/components/ui/SectionHeader";

export default function PeopleSection({
  portalId,
  members,
}: {
  portalId: number;
  members: MemberCardData[];
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const refresh = () => router.refresh();

  return (
    <div>
      <SectionHeader
        trailing={
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] min-h-11 inline-flex items-center gap-1 rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Icon icon={Plus} size={16} /> Add
          </button>
        }
      >
        Travellers ({members.length})
      </SectionHeader>
      {members.length === 0 ? (
        <p className="text-ui-secondary text-ui-muted">No travellers yet. Add the first one.</p>
      ) : (
        <div className="space-y-3">
          {members.map((m) => (
            <MemberCard key={m.id} portalId={portalId} member={m} onChanged={refresh} />
          ))}
        </div>
      )}
      {adding && (
        <AddTravellerSheet
          portalId={portalId}
          onClose={() => setAdding(false)}
          onAdded={refresh}
        />
      )}
    </div>
  );
}
