"use client";

import React, { useEffect, useState } from "react";
import PortalPreviewLink from "./PortalPreviewLink";

/** "Continue" card for the last portal opened, on the Preview tab. */
export default function LastPortalCard({
  portals,
}: {
  portals: { id: number; name: string }[];
}) {
  const [lastId, setLastId] = useState<number | null>(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem("mct-last-portal");
      if (raw) setLastId(Number(raw));
    } catch {}
  }, []);
  const portal = portals.find((p) => p.id === lastId);
  if (!portal) return null;
  return (
    <PortalPreviewLink
      portalId={portal.id}
      className="block bg-primary text-white rounded-lg p-4 shadow-sm mb-4 hover:opacity-90"
    >
      <p className="text-xs opacity-80">Last opened</p>
      <p className="font-semibold">{portal.name} →</p>
    </PortalPreviewLink>
  );
}
