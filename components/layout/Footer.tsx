import React from "react";
import Link from "next/link";
import Certifications from "./Certifications";
import { getAllSettings } from "@/lib/settings";
import { safeHttpUrl } from "@/lib/theme";

export default async function Footer() {
  const settings = await getAllSettings();
  const year = new Date().getFullYear();

  // Blank means omitted (settings surface, 2026-11-30): the old
  // bare-domain fallbacks linked to instagram.com/youtube.com when
  // unset. Only plain http(s) values render as links — the
  // desktop form accepts anything, including javascript:.
  const instagramUrl = safeHttpUrl(settings.instagram_url);
  const youtubeUrl = safeHttpUrl(settings.youtube_url);

  return (
    <footer className="bg-gray-50 border-t border-gray-200 mt-16">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div>
            <h3 className="font-semibold text-[var(--color-primary)] mb-2">
              {settings.site_name || "MyCalTravels"}
            </h3>
            <p className="text-sm text-gray-600">
              {settings.tagline || "Travel can be big or small and I'm here to write it all"}
            </p>
          </div>

          <div>
            <h4 className="font-medium text-gray-800 mb-2">Quick Links</h4>
            <ul className="text-sm">
              <li><Link href="/videos" className="inline-flex min-h-11 items-center text-gray-600 hover:text-[var(--color-primary)]">Videos</Link></li>
              <li><Link href="/about" className="inline-flex min-h-11 items-center text-gray-600 hover:text-[var(--color-primary)]">About</Link></li>
              <li><Link href="/privacy" className="inline-flex min-h-11 items-center text-gray-600 hover:text-[var(--color-primary)]">Privacy Policy</Link></li>
              <li><Link href="/contact" className="inline-flex min-h-11 items-center text-gray-600 hover:text-[var(--color-primary)]">Contact</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-medium text-gray-800 mb-2">Connect</h4>
            <div className="flex gap-4 mb-4">
              {instagramUrl !== "" && (
                <a
                  href={instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-gray-600 hover:text-pink-600 text-sm"
                  aria-label="Visit our Instagram page"
                >
                  Instagram
                </a>
              )}
              {youtubeUrl !== "" && (
                <a
                  href={youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-gray-600 hover:text-red-600 text-sm"
                  aria-label="Visit our YouTube channel"
                >
                  YouTube
                </a>
              )}
            </div>
            <Certifications />
          </div>
        </div>

        <div className="mt-8 pt-4 border-t border-gray-200 text-center">
          <p className="text-xs text-gray-500">
            © {year} {settings.site_name || "MyCalTravels"}. All rights reserved.
          </p>
          {settings.footer_text && (
            <p className="text-xs text-gray-500 mt-1">{settings.footer_text}</p>
          )}
          <Link
            href="/admin/login"
            className="inline-flex min-h-11 items-center px-3 mt-2 text-xs text-gray-500 hover:text-gray-700 transition-colors"
            aria-label="Admin login"
          >
            Admin
          </Link>
        </div>
      </div>
    </footer>
  );
}
