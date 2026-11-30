import React from "react";
import TabBar from "@/components/mobile/TabBar";
import InstallButton from "@/components/mobile/InstallButton";
import NewLookNote from "@/components/mobile/NewLookNote";

/**
 * Phone companion chrome: sticky header, centred column, bottom tab
 * bar. Everything under /m renders inside this except the bare
 * portal client preview (preview plan Slice 3).
 *
 * UI polish pass (2026-11-30): tinted canvas + white header on the
 * --ui-* tokens. Layout, copy and structure unchanged.
 */
export default function MobileShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <header className="sticky top-0 z-40 bg-surface border-b border-ui-border">
        <div className="max-w-2xl mx-auto px-3 h-14 flex items-center justify-between">
          <span className="font-sans font-semibold text-ui-text">MyCalTravels</span>
          <InstallButton />
        </div>
      </header>
      <main className="flex-1 w-full max-w-2xl mx-auto px-3 py-4 pb-28">
        <NewLookNote />
        {children}
      </main>
      <TabBar />
    </div>
  );
}
