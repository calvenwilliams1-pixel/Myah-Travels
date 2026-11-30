"use client";

import React from "react";
import { useRouter } from "next/navigation";
import LookPicker, { type LookPatch } from "@/components/theme/LookPicker";
import { mutationFetch } from "@/lib/client/pending-mutations";

/** /m trip-hub "Look" section: same picker as desktop, mobile API. */
export default function LookSection({
  itineraryId,
  themePack,
  themeArt,
}: {
  itineraryId: number;
  themePack: string | null;
  themeArt: string | null;
}) {
  const router = useRouter();

  async function onSave(patch: LookPatch) {
    await mutationFetch(`/api/m/itineraries/${itineraryId}/theme`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    router.refresh();
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <LookPicker themePack={themePack} themeArt={themeArt} onSave={onSave} />
    </div>
  );
}
