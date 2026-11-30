import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, getUserTotpStatus } from "@/lib/auth";
import ThemeProvider from "@/components/theme/ThemeProvider";
import TabBar from "@/components/mobile/TabBar";
import InstallButton from "@/components/mobile/InstallButton";
import ServiceWorker from "@/components/mobile/ServiceWorker";
import HealthPing from "@/components/mobile/HealthPing";

export const viewport = {
  themeColor: "#374151",
  width: "device-width",
  initialScale: 1,
  // Shrink the layout viewport when the keyboard opens so the post
  // editor's docked toolbar sits above the keyboard (Chrome 108+).
  interactiveWidget: "resizes-content" as const,
};

export const metadata = {
  title: "MyCalTravels",
  appleWebApp: { capable: true, title: "MyCalTravels" },
};

/**
 * Phone companion shell (companion plan Phase 0). Same admin
 * session as the desktop dashboard; the gate mirrors the dashboard
 * layout so an unfinished setup or missing 2FA lands in the same
 * place it would on desktop.
 */
export default async function MobileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/admin/login");
  if (!user.hasCompletedSetup || user.mustChangePassword) {
    redirect("/admin/setup");
  }
  if (process.env.TOTP_ENFORCEMENT === "true") {
    const totpStatus = await getUserTotpStatus(Number(user.id));
    if (!totpStatus.totpEnabled) redirect("/admin/enroll-2fa");
  }

  return (
    <ThemeProvider>
      <ServiceWorker />
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <header className="sticky top-0 z-40 bg-white border-b border-gray-200">
          <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
            <span className="font-semibold text-gray-900">MyCalTravels</span>
            <InstallButton />
          </div>
        </header>
        <HealthPing />
        <main className="flex-1 w-full max-w-2xl mx-auto px-4 py-4 pb-28">
          {children}
        </main>
        <TabBar />
      </div>
    </ThemeProvider>
  );
}
