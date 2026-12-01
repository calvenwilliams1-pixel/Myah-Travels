import React from "react";

// Metadata for the (client-component) search page. Moved under
// (public) in the bug-hunt R3 fix (2026-12-01) for site chrome.
// Search-result pages stay out of the index.
export const metadata = {
  title: "Search | MyCalTravels",
  description: "Search MyCalTravels posts and stories.",
  alternates: { canonical: "/search" },
  robots: { index: false, follow: true },
};

export default function SearchLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
