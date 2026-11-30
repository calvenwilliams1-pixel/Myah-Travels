import React from "react";

/*
 * UI polish pass (2026-11-30) — grouped list card: one white surface
 * on the tinted canvas, hairline dividers between rows, one shadow
 * for the whole group (cheap to paint on long lists). Rows are
 * ListRow children.
 */

interface ListGroupProps {
  children: React.ReactNode;
  className?: string;
  /** Accessible name when the group is a list of links/actions. */
  "aria-label"?: string;
}

export function ListGroup({ children, className = "", ...props }: ListGroupProps) {
  return (
    <div
      className={`overflow-hidden rounded-ui-lg border border-ui-border bg-surface shadow-card divide-y divide-ui-border ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
