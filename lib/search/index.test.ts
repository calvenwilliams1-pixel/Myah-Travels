// Search regression tests (bug hunt B-2, 2026-12-01).
// Runs against the clone's real site.db like the other lib suites;
// fixture cleanup removes the post and its search_index row.

import { describe, it, expect, afterAll } from "vitest";
import { sqlite } from "@/lib/db";
import { searchContent } from "./index";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const word = `zqx${uniq().replace(/[^a-z0-9]/gi, "")}word`;
const slug = `search-test-${word}`;
let postId: number | null = null;

afterAll(() => {
  if (postId !== null) {
    sqlite
      .prepare("DELETE FROM search_index WHERE content_type = 'post' AND content_id = ?")
      .run(postId);
    sqlite.prepare("DELETE FROM posts WHERE id = ?").run(postId);
  }
});

describe("searchContent", () => {
  it("returns the post slug so result links can open /blog/<slug>", async () => {
    const info = sqlite
      .prepare(
        "INSERT INTO posts (title, slug, content, status) VALUES (?, ?, ?, 'published')"
      )
      .run(`Search test ${word}`, slug, `Body mentioning ${word} here.`);
    postId = Number(info.lastInsertRowid);

    const results = await searchContent(word);
    const hit = results.find((r) => r.contentId === postId);
    expect(hit).toBeDefined();
    expect(hit?.contentType).toBe("post");
    expect(hit?.slug).toBe(slug);
  });
});
