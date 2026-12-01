"use client";

import React, { useEffect, useState } from "react";
import PortalPreviewLink from "./PortalPreviewLink";
import { ArrowRight } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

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
      className="block bg-primary text-[var(--color-on-primary)] rounded-ui-lg p-4 shadow-card mb-4 transition duration-press hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
    >
      <p className="font-sans text-ui-caption opacity-80">Last opened</p>
      <p className="flex items-center gap-1 font-sans font-semibold">{portal.name} <Icon icon={ArrowRight} size={16} /></p>
    </PortalPreviewLink>
  );
}
