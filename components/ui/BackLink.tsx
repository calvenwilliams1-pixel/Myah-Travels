import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI round 2 (2026-12-01) — the "← Label" back link used at the
 * top of every /m sub-screen, with the arrow as a lucide icon
 * (glyph purge). Same place, same words, same 44px target.
 */

interface BackLinkProps {
  href: string;
  children: React.ReactNode;
  className?: string;
}

export function BackLink({ href, children, className = "" }: BackLinkProps) {
  return (
    <Link
      href={href}
      className={`inline-flex min-h-11 items-center gap-1 rounded-ui-sm font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
    >
      <Icon icon={ArrowLeft} size={16} />
      {children}
    </Link>
  );
}
