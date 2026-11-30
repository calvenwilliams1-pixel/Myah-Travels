import React from "react";
import Link from "next/link";
import { newInquiryCount } from "@/lib/mobile-api/clients";

export const dynamic = "force-dynamic";

const BUTTONS = [
  {
    href: "/m/posts",
    label: "Posts",
    blurb: "Write and publish your stories",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-8 h-8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" />
      </svg>
    ),
  },
  {
    href: "/m/trips",
    label: "Trips",
    blurb: "Build itineraries day by day",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-8 h-8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.5-2.5v-13L9 7l6-2.5L20.5 7v13L15 17.5 9 20Zm0 0V7m6 10.5v-13" />
      </svg>
    ),
  },
  {
    href: "/m/portals",
    label: "Portals",
    blurb: "Client trips, links and documents",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-8 h-8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Zm10 1h3a1 1 0 0 1 1 1c0 2.2-1.8 4-4 4M7 5H4a1 1 0 0 0-1 1c0 2.2 1.8 4 4 4" />
      </svg>
    ),
  },
  {
    href: "/m/people",
    label: "People",
    blurb: "Your clients and travellers",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-8 h-8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a4 4 0 0 0-3-3.87M9 20H4v-2a4 4 0 0 1 3-3.87m6-1.13a4 4 0 1 0-4-4m4 4a4 4 0 0 1 4-4m-4 4v.01" />
        <circle cx="9" cy="7" r="4" />
      </svg>
    ),
  },
  {
    href: "/m/preview",
    label: "Preview",
    blurb: "See your site like a visitor",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-8 h-8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
];

export default async function MobileHomePage() {
  const newInquiries = await newInquiryCount();
  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">What would you like to do?</h1>
      <p className="text-sm text-gray-500 mb-4">Tap a button to get started.</p>
      <div className="grid grid-cols-2 gap-3">
        {BUTTONS.map((b) => (
          <Link
            key={b.href}
            href={b.href}
            className="relative block bg-white border border-gray-200 rounded-xl p-3 shadow-sm hover:border-primary active:border-primary"
          >
            {b.href === "/m/people" && newInquiries > 0 && (
              <span
                className="absolute top-2 right-2 min-w-5 h-5 px-1 rounded-full bg-blue-600 text-white text-xs font-semibold flex items-center justify-center"
                aria-label={`${newInquiries} new ${newInquiries === 1 ? "inquiry" : "inquiries"}`}
              >
                {newInquiries}
              </span>
            )}
            <span className="text-primary">{b.icon}</span>
            <span className="block font-semibold text-gray-900 mt-2">{b.label}</span>
            <span className="block text-xs text-gray-500 mt-0.5">{b.blurb}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
