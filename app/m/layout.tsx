import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, getUserTotpStatus } from "@/lib/auth";
import ThemeProvider from "@/components/theme/ThemeProvider";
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
 * Phone companion root (preview plan Slice 3). Auth gate + providers
 * only — the visible chrome (header, tab bar, centred column) lives
 * in (shell)/layout.tsx so the portal client preview under (bare)/
 * can render full-bleed exactly as the client sees it. URLs are
 * unchanged by the route groups.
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
      <HealthPing />
      {children}
    </ThemeProvider>
  );
}
