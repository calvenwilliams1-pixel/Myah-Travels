import React from "react";
import TabBar from "@/components/mobile/TabBar";
import InstallButton from "@/components/mobile/InstallButton";

/**
 * Phone companion chrome: sticky header, centred column, bottom tab
 * bar. Everything under /m renders inside this except the bare
 * portal client preview (preview plan Slice 3).
 */
export default function MobileShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <header className="sticky top-0 z-40 bg-white border-b border-gray-200">
        <div className="max-w-2xl mx-auto px-3 h-14 flex items-center justify-between">
          <span className="font-semibold text-gray-900">MyCalTravels</span>
          <InstallButton />
        </div>
      </header>
      <main className="flex-1 w-full max-w-2xl mx-auto px-3 py-4 pb-28">
        {children}
      </main>
      <TabBar />
    </div>
  );
}
