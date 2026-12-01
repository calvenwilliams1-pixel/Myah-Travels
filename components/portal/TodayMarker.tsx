"use client";

import { useEffect } from "react";
import { computeTodayInTimezone } from "@/lib/itineraries/derive";

/**
 * Marks today's day card on the itinerary page. Server-rendered
 * cards carry data-date + data-tz; this effect recomputes "today"
 * in each card's timezone at view time, so a cached offline page
 * still highlights the right day. In standalone (installed) mode it
 * also scrolls today's card into view, once per page per session.
 */
export default function TodayMarker() {
  useEffect(() => {
    const elements = document.querySelectorAll<HTMLElement>("[data-date][data-tz]");
    let todayEl: HTMLElement | null = null;
    elements.forEach((el) => {
      const date = el.getAttribute("data-date");
      const tz = el.getAttribute("data-tz") || null;
      if (!date) return;
      if (computeTodayInTimezone(tz) === date) {
        el.classList.add("is-today");
        el.setAttribute("data-today", "1");
        if (!todayEl) todayEl = el;
      }
    });

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone && todayEl) {
      const flag = `mct-today-scrolled:${window.location.pathname}`;
      try {
        if (!sessionStorage.getItem(flag)) {
          sessionStorage.setItem(flag, "1");
          (todayEl as HTMLElement).scrollIntoView({ block: "start" });
        }
      } catch {
        // sessionStorage unavailable: skip the scroll rather than loop.
      }
    }
  }, []);

  return null;
}
