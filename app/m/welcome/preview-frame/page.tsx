import React from "react";
import type { Metadata } from "next";
import WelcomePreviewFrame from "@/components/mobile/WelcomePreviewFrame";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Welcome preview",
  robots: { index: false, follow: false },
};

/**
 * Iframe target for the welcome editor's live preview. Lives
 * outside (shell) so it renders full-bleed like the public
 * homepage; the /m layout still gates it behind sign-in.
 */
export default function WelcomePreviewFramePage() {
  return <WelcomePreviewFrame />;
}
