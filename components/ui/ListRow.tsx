import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Icon } from "./Icon";

/*
 * UI polish pass (2026-11-30) — one row inside a ListGroup.
 * min-height 56px, 44px+ touch target, pressed state is a tint +
 * slight scale (transform/opacity only, 100ms). Renders a Link
 * when `href` is set, a button when `onPress` is set, else a div.
 * Visible text is passed through untouched — accessible names stay
 * byte-identical to the pre-polish markup.
 */

interface ListRowProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Thumbnail, IconBadge, avatar… rendered before the text. */
  leading?: React.ReactNode;
  /** Chip, timestamp… rendered after the text, before the chevron. */
  trailing?: React.ReactNode;
  chevron?: boolean;
  href?: string;
  onPress?: () => void;
  className?: string;
}

const ROW_CLASSES =
  "flex w-full min-h-[56px] items-center gap-3 px-3 py-2.5 text-left " +
  "transition duration-100 active:scale-[0.99] active:bg-black/[0.04] " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary";

export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  chevron = false,
  href,
  onPress,
  className = "",
}: ListRowProps) {
  const content = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-sans text-[15px] font-medium leading-5 text-ui-text">
          {title}
        </span>
        {subtitle != null && (
          <span className="mt-0.5 block font-sans text-[13px] leading-[18px] text-ui-muted">
            {subtitle}
          </span>
        )}
      </span>
      {trailing}
      {chevron && <Icon icon={ChevronRight} size={16} className="shrink-0 text-ui-subtle" />}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`${ROW_CLASSES} ${className}`}>
        {content}
      </Link>
    );
  }
  if (onPress) {
    return (
      <button type="button" onClick={onPress} className={`${ROW_CLASSES} ${className}`}>
        {content}
      </button>
    );
  }
  return <div className={`${ROW_CLASSES} ${className}`}>{content}</div>;
}
