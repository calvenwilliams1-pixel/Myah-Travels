"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { House, PenLine, Map, Luggage } from "lucide-react";
import { TabBarItem } from "@/components/ui/TabBarItem";

/*
 * UI polish pass (2026-11-30): hand-drawn inline SVGs replaced with
 * lucide icons via TabBarItem (icon + label, active = brand primary
 * on a soft tint pill). Tab order, labels and hrefs unchanged.
 */

const TABS = [
  { href: "/m", label: "Home", exact: true, icon: House },
  { href: "/m/posts", label: "Posts", exact: false, icon: PenLine },
  { href: "/m/trips", label: "Trips", exact: false, icon: Map },
  { href: "/m/portals", label: "Portals", exact: false, icon: Luggage },
];

export default function TabBar() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Companion"
      className="fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-ui-border"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="max-w-[960px] mx-auto grid grid-cols-4">
        {TABS.map((tab) => {
          const active = tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(tab.href + "/");
          return (
            <TabBarItem
              key={tab.href}
              href={tab.href}
              label={tab.label}
              icon={tab.icon}
              active={active}
            />
          );
        })}
      </div>
    </nav>
  );
}
