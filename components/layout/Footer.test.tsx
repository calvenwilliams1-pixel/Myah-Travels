// Footer social hardening (settings surface P1, 2026-11-30):
// blank means omitted (no bare-domain fallbacks), and a stored
// javascript: value never renders as an href. Runs against the
// clone's real site.db; the touched settings rows are
// snapshotted and restored exactly.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// lib/settings wraps getAllSettings in React cache(), which only
// exists in the RSC runtime — identity-mock it for tests.
vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});
// Certifications is a nested async server component; its own
// visibility filter is covered at the lib level.
vi.mock("./Certifications", () => ({ default: () => null }));

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { settings } from "@/drizzle/schema";
import Footer from "./Footer";

const KEYS = ["instagram_url", "youtube_url"];
let savedRows: { key: string; value: string | null; updatedAt: string | null }[] = [];

async function setRows(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}

beforeAll(async () => {
  savedRows = await db.select().from(settings).where(inArray(settings.key, KEYS));
});

afterAll(async () => {
  await db.delete(settings).where(inArray(settings.key, KEYS));
  for (const row of savedRows) {
    await db.insert(settings).values(row);
  }
});

async function renderFooter(): Promise<string> {
  return renderToStaticMarkup(await Footer());
}

describe("Footer social links", () => {
  it("renders both links when set", async () => {
    await setRows({
      instagram_url: "https://www.instagram.com/mycaltravels",
      youtube_url: "https://youtube.com/@mycaltravels",
    });
    const html = await renderFooter();
    expect(html).toContain('href="https://www.instagram.com/mycaltravels"');
    expect(html).toContain('href="https://youtube.com/@mycaltravels"');
  });

  it("omits blank links instead of falling back to bare domains", async () => {
    await setRows({ instagram_url: "", youtube_url: "" });
    const html = await renderFooter();
    expect(html).not.toContain("instagram.com");
    expect(html).not.toContain("youtube.com");
    expect(html).not.toContain("Instagram");
    expect(html).not.toContain("YouTube");
  });

  it("never renders a stored javascript: value as an href", async () => {
    await setRows({
      instagram_url: "javascript:alert(1)",
      youtube_url: "data:text/html,<script>1</script>",
    });
    const html = await renderFooter();
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
  });
});
