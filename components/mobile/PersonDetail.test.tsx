// PersonDetail deferred-delete behaviour (pass4-jobs R4, Risky #60):
// each delete arms its own 6s commit timer. Deleting a second note
// inside the window must not cancel the first note's commit; undo
// restores only the note the toast targets; unmount cancels pending
// commits (the note survives — the documented safe direction).

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import PersonDetailScreen from "./PersonDetail";
import type { PersonDetail } from "@/lib/mobile-api/clients";

// The note sheet is not exercised by these tests.
vi.mock("./NoteSheet", () => ({ default: () => null }));

function makeDetail(): PersonDetail {
  return {
    person: {
      id: 7,
      name: "R60 Test",
      email: "r60@example.com",
      inquiryId: null,
      createdAt: null,
      updatedAt: null,
    },
    trips: [],
    notes: {
      global: [
        {
          id: 11,
          content: "Note A",
          portalId: null,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: null,
        },
        {
          id: 12,
          content: "Note B",
          portalId: null,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: null,
        },
      ],
      byTrip: [],
    },
  };
}

const fetchMock = vi.fn(async () => ({
  ok: true,
  status: 200,
  json: async () => ({}),
}));

function deleteCalls(): string[] {
  return fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "DELETE")
    .map(([url]) => String(url));
}

function clickDelete(content: string) {
  const card = screen.getByText(content).closest("div");
  if (!card) throw new Error(`card for ${content} not found`);
  fireEvent.click(within(card).getByRole("button", { name: "Delete" }));
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PersonDetail deferred delete", () => {
  it("two deletes inside the undo window both commit", async () => {
    render(<PersonDetailScreen detail={makeDetail()} />);
    clickDelete("Note A");
    clickDelete("Note B");
    expect(screen.queryByText("Note A")).toBeNull();
    expect(screen.queryByText("Note B")).toBeNull();
    await advance(6000);
    const calls = deleteCalls();
    expect(calls).toHaveLength(2);
    expect(calls.some((u) => u.endsWith("/notes/11"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/notes/12"))).toBe(true);
  });

  it("undo restores only the most recent delete; the earlier delete still commits", async () => {
    render(<PersonDetailScreen detail={makeDetail()} />);
    clickDelete("Note A");
    clickDelete("Note B");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    // B is back, A stays gone.
    expect(screen.getByText("Note B")).toBeTruthy();
    expect(screen.queryByText("Note A")).toBeNull();
    await advance(6000);
    const calls = deleteCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].endsWith("/notes/11")).toBe(true);
  });

  it("a single delete commits after the window", async () => {
    render(<PersonDetailScreen detail={makeDetail()} />);
    clickDelete("Note A");
    await advance(6000);
    const calls = deleteCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].endsWith("/notes/11")).toBe(true);
  });

  it("undo inside the window cancels that note's commit", async () => {
    render(<PersonDetailScreen detail={makeDetail()} />);
    clickDelete("Note A");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("Note A")).toBeTruthy();
    await advance(6000);
    expect(deleteCalls()).toHaveLength(0);
  });

  it("unmount cancels pending commits — the note survives", async () => {
    const { unmount } = render(<PersonDetailScreen detail={makeDetail()} />);
    clickDelete("Note A");
    clickDelete("Note B");
    unmount();
    await advance(6000);
    expect(deleteCalls()).toHaveLength(0);
  });
});
