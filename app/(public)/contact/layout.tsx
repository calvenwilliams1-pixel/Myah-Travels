import React from "react";

// Metadata for the (client-component) contact page. The page moved
// under (public) in the bug-hunt R3 fix (2026-12-01) so it renders
// with site header/footer/theme like every other public page.
export const metadata = {
  title: "Contact | MyCalTravels",
  description: "Start planning your trip with Myah, travel writer and agent.",
  alternates: { canonical: "/contact" },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
