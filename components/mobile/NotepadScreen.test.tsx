// NotepadScreen outbox behaviour (pass4-jobs R5, Risky #61): one
// note that 500s must not block the notes behind it; queued notes
// retry on a backoff timer while the app stays open and can be
// removed from the phone (they never reached the server).

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import NotepadScreen from "./NotepadScreen";

const OUTBOX = "mct:notepad-outbox:v1";
let nextId = 2000;

const fetchMock = vi.fn();

function seedOutbox(contents: string[]) {
  localStorage.setItem(
    OUTBOX,
    JSON.stringify(
      contents.map((content, i) => ({
        clientId: `c${i}`,
        portalId: 20,
        content,
        tags: null,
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
              entry: {
                id: nextId++,
                content,
                tags: null,
                personLinks: [],
                createdAt: "2026-12-03T00:00:00.000Z",
                updatedAt: "2026-12-03T00:00:00.000Z",
              },
            }
          : { error: { message: `err ${status}` } },
    };
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderScreen() {
  return render(
    <NotepadScreen portalId={20} initialEntries={[]} members={[]} initialTags={[]} />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  fetchMock.mockClear();
  nextId = 2000;
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("NotepadScreen outbox (pass4-jobs R5)", () => {
  it("flush continues past a 5xx — later notes send, the failed note stays queued", async () => {
    seedOutbox(["BAD", "GOOD1", "GOOD2"]);
    respond({ BAD: 500 });
    renderScreen();
    await advance(0);
    expect(postContents()).toEqual(["BAD", "GOOD1", "GOOD2"]);
    expect(outboxContents()).toEqual(["BAD"]);
    expect(screen.getByText("GOOD1")).toBeTruthy();
    expect(screen.getByText("GOOD2")).toBeTruthy();
    expect(screen.getAllByText(/Saved on this phone/)).toHaveLength(1);
  });

  it("Remove drops only that queued note", async () => {
    seedOutbox(["BAD", "GOOD1"]);
    respond({ BAD: 500 });
    renderScreen();
    await advance(0);
    const card = screen.getByText("BAD").closest("div");
    if (!card) throw new Error("BAD card not found");
    fireEvent.click(within(card).getByRole("button", { name: "Remove" }));
    expect(screen.queryByText("BAD")).toBeNull();
    expect(screen.getByText("GOOD1")).toBeTruthy();
    expect(outboxContents()).toEqual([]);
  });

  it("retry timer re-flushes a stuck note without a remount", async () => {
    seedOutbox(["BAD"]);
    respond({ BAD: 500 });
    renderScreen();
    await advance(0);
    expect(postContents()).toHaveLength(1);
    await advance(4999);
    expect(postContents()).toHaveLength(1);
    await advance(1);
    expect(postContents()).toHaveLength(2);
  });
});
