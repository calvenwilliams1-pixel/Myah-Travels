import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/portals/7/notepad",
}));

import PortalTabs from "@/components/admin/portals/PortalTabs";

// R3 pins: the strip holds the portal sections, each linking to the
// screen that lives at that URL. Parity pass 2026-12-01 added the
// Notices section (desktop twin of the /m notices manager).
describe("PortalTabs (R3)", () => {
  it("renders the five tabs with their destinations", () => {
    render(<PortalTabs portalId={7} />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Members", "/admin/portals/7"],
      ["Wall", "/admin/portals/7/edit"],
      ["Notices", "/admin/portals/7/notices"],
      ["Itinerary", "/admin/portals/7/itinerary"],
      ["Notepad", "/admin/portals/7/notepad"],
    ]);
  });

  it("marks the current section as the active tab", () => {
    render(<PortalTabs portalId={7} />);
    expect(screen.getByText("Notepad").getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Members").getAttribute("aria-current")).toBeNull();
  });
});
