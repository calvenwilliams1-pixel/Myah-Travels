"use client";

import { useEffect } from "react";

/** Remembers the last portal opened so Preview can offer it first. */
export default function RememberPortal({ portalId }: { portalId: number }) {
  useEffect(() => {
    try {
      localStorage.setItem("mct-last-portal", String(portalId));
    } catch {}
  }, [portalId]);
  return null;
}
