import React from "react";
import "./globals.css";
import { ToastProvider } from "@/components/ui/toast/ToastProvider";
import { fontVariables } from "@/lib/theme/fonts";
import { buildMetadata, siteBaseUrl } from "@/lib/seo";
import { loadSiteSeo } from "@/lib/seo-server";

// Site-wide share defaults (bug hunt C1, 2026-12-01): og:/twitter: cards
// from settings so any shared link gets a rich preview. No canonical
// here — children would inherit it and all point at "/"; pages set
// their own. metadataBase makes relative image paths absolute.
export async function generateMetadata() {
  const site = await loadSiteSeo();
  return {
    metadataBase: new URL(siteBaseUrl()),
    ...buildMetadata({
      site,
      title: site.siteName,
      description: site.tagline,
    }),
  };
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="min-h-screen bg-white font-sans text-gray-900 antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
