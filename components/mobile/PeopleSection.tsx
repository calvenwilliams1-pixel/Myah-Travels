"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import MemberCard, { type MemberCardData } from "./MemberCard";
import AddTravellerSheet from "./AddTravellerSheet";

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
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-semibold">Travellers ({members.length})</h2>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="text-sm font-medium text-primary"
        >
          + Add
        </button>
      </div>
      {members.length === 0 ? (
        <p className="text-sm text-gray-500">No travellers yet. Add the first one.</p>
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
