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

describe("PersonDetail outbox (pass4-jobs R5)", () => {
  const OUTBOX = "mct:person-notes-outbox:v1";
  let nextId = 1000;

  function makeEmptyDetail(): PersonDetail {
    const d = makeDetail();
    d.notes = { global: [], byTrip: [] };
    return d;
  }

  function seedOutbox(contents: string[]) {
    localStorage.setItem(
      OUTBOX,
      JSON.stringify(
        contents.map((content, i) => ({
          clientId: `c${i}`,
          personId: 7,
          content,
          portalId: null,
          idempotencyKey: `k${i}`,
          createdAt: "2026-12-03T00:00:00.000Z",
        }))
      )
    );
  }

  function outboxContents(): string[] {
    return (JSON.parse(localStorage.getItem(OUTBOX) ?? "[]") as { content: string }[]).map(
      (i) => i.content
    );
  }

  function postContents(): string[] {
    return fetchMock.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)).content as string);
  }

  function respond(statusByContent: Record<string, number>) {
    fetchMock.mockImplementation(async (_url: unknown, init?: RequestInit) => {
      const content = JSON.parse(String(init?.body ?? "{}")).content as string;
      const status = statusByContent[content] ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () =>
          status === 200
            ? {
                note: {
                  id: nextId++,
                  content,
                  portalId: null,
                  createdAt: "2026-12-03T00:00:00.000Z",
                  updatedAt: null,
                },
              }
            : { error: { message: `err ${status}` } },
      };
    });
  }

  beforeEach(() => {
    nextId = 1000;
  });

  afterEach(() => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
    }));
  });

  it("flush continues past a 5xx — later notes send, the failed note stays queued", async () => {
    seedOutbox(["BAD", "GOOD1", "GOOD2"]);
    respond({ BAD: 500 });
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    expect(postContents()).toEqual(["BAD", "GOOD1", "GOOD2"]);
    expect(outboxContents()).toEqual(["BAD"]);
    expect(screen.getByText("GOOD1")).toBeTruthy();
    expect(screen.getByText("GOOD2")).toBeTruthy();
    expect(screen.getAllByText("Saved on this phone")).toHaveLength(1);
  });

  it("422 still drops the note (and the flush continues)", async () => {
    seedOutbox(["BAD422", "GOOD1"]);
    respond({ BAD422: 422 });
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    expect(postContents()).toEqual(["BAD422", "GOOD1"]);
    expect(outboxContents()).toEqual([]);
    expect(screen.getByText("err 422")).toBeTruthy();
  });

  it("retry timer fires with backoff while notes stay queued", async () => {
    seedOutbox(["BAD"]);
    respond({ BAD: 500 });
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    expect(postContents()).toHaveLength(1);
    await advance(4999);
    expect(postContents()).toHaveLength(1);
    await advance(1);
    expect(postContents()).toHaveLength(2);
    await advance(9999);
    expect(postContents()).toHaveLength(2);
    await advance(1);
    expect(postContents()).toHaveLength(3);
  });

  it("no retry is scheduled once the queue drains", async () => {
    seedOutbox(["GOOD1"]);
    respond({});
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    expect(postContents()).toHaveLength(1);
    await advance(120000);
    expect(postContents()).toHaveLength(1);
  });

  it("Remove drops only that queued note", async () => {
    seedOutbox(["BAD", "GOOD1"]);
    respond({ BAD: 500 });
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    const card = screen.getByText("BAD").closest("div");
    if (!card) throw new Error("BAD card not found");
    fireEvent.click(within(card).getByRole("button", { name: "Remove" }));
    expect(screen.queryByText("BAD")).toBeNull();
    expect(screen.getByText("GOOD1")).toBeTruthy();
    expect(outboxContents()).toEqual([]);
  });

  it("an online event during an in-flight flush does not double-flush", async () => {
    seedOutbox(["GOOD1"]);
    let release: (v: unknown) => void = () => {};
    fetchMock.mockImplementation(
      () => new Promise((res) => { release = res as (v: unknown) => void; })
    );
    render(<PersonDetailScreen detail={makeEmptyDetail()} />);
    await advance(0);
    expect(postContents()).toHaveLength(1);
    fireEvent(window, new Event("online"));
    await advance(0);
    expect(postContents()).toHaveLength(1);
    release({
      ok: true,
      status: 200,
      json: async () => ({
        note: {
          id: 4242,
          content: "GOOD1",
          portalId: null,
          createdAt: "2026-12-03T00:00:00.000Z",
          updatedAt: null,
        },
      }),
    });
    await advance(0);
    expect(outboxContents()).toEqual([]);
    expect(postContents()).toHaveLength(1);
  });
});
