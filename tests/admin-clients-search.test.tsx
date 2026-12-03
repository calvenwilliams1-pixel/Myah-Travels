import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";

// Bug-hunt pass3 R4 (Risky fix #44): the admin Clients search row overflowed
// a 360px viewport — the `flex-1` input could not shrink below its intrinsic
// width (260px, min-width:auto), pushing the Search button 15px past the
// right edge (page scrollWidth 375 on a 360px screen). The people tab has the
// same row, and its Clear button landed 99px past the edge at 360px. Fix:
// min-w-0 on both inputs, shrink-0 on the buttons. Layout only — the search
// behaviour (GET form param on inquiries, client fetch on people) is pinned
// below. The /m counterparts use standalone w-full search inputs (no flex
// row) and were verified clean live; the Playwright probe measures pixels.

const CLIENTS = [
  {
    id: 1,
    fullName: "Ada Traveller",
    email: "ada@example.com",
    phone: null,
    destination: "Japan",
    status: "new",
    createdAt: "2026-12-01T00:00:00.000Z",
  },
];

vi.mock("@/lib/clients", () => ({
  getClients: vi.fn(async () => CLIENTS),
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn(async () => ({ id: 2 })),
}));

import ClientsPage from "@/app/admin/(dashboard)/clients/page";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("admin Clients search row layout (pass3 R4)", () => {
  it("inquiries: search input can shrink inside the flex row", async () => {
    const ui = await ClientsPage({ searchParams: {} });
    render(ui);
    const input = screen.getByPlaceholderText(
      "Search by name, email, or destination..."
    );
    expect(input.className).toContain("flex-1");
    expect(input.className).toContain("min-w-0");
  });

  it("inquiries: Search button keeps its size (shrink-0)", async () => {
    const ui = await ClientsPage({ searchParams: {} });
    render(ui);
    const button = screen.getByRole("button", { name: "Search" });
    expect(button.className).toContain("shrink-0");
  });

  it("inquiries: search behaviour untouched (GET param + submit)", async () => {
    const ui = await ClientsPage({ searchParams: { search: "Japan" } });
    const { container } = render(ui);
    const input = container.querySelector('input[name="search"]');
    expect(input).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("Japan");
    const button = screen.getByRole("button", { name: "Search" });
    expect(button.getAttribute("type")).toBe("submit");
    expect(input!.closest("form")).toBe(button.closest("form"));
  });

  it("people: search input can shrink inside the flex row", async () => {
    const ui = await ClientsPage({ searchParams: { tab: "people" } });
    render(ui);
    const input = await screen.findByPlaceholderText("Search by name or email...");
    expect(input.className).toContain("flex-1");
    expect(input.className).toContain("min-w-0");
  });

  it("people: Search and Clear buttons keep their size (shrink-0)", async () => {
    const ui = await ClientsPage({ searchParams: { tab: "people" } });
    render(ui);
    const input = await screen.findByPlaceholderText("Search by name or email...");
    expect(screen.getByRole("button", { name: "Search" }).className).toContain(
      "shrink-0"
    );
    fireEvent.change(input, { target: { value: "ada" } });
    const clear = await screen.findByRole("button", { name: "Clear" });
    expect(clear.className).toContain("shrink-0");
  });

  it("people: Clear still resets the query", async () => {
    const ui = await ClientsPage({ searchParams: { tab: "people" } });
    render(ui);
    const input = (await screen.findByPlaceholderText(
      "Search by name or email..."
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "ada" } });
    const clear = await screen.findByRole("button", { name: "Clear" });
    fireEvent.click(clear);
    expect(input.value).toBe("");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
