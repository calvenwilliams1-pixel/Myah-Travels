// Search regression tests (bug hunt B-2 + R1, 2026-12-01).
// Runs against the clone's real site.db like the other lib suites;
// fixture cleanup removes the posts and their search_index rows.

import { describe, it, expect, afterAll } from "vitest";
import { sqlite } from "@/lib/db";
import { searchContent, plainTextFromContent, buildSnippet } from "./index";

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const word = `zqx${uniq().replace(/[^a-z0-9]/gi, "")}word`;
const slug = `search-test-${word}`;
const blockWord = `zqx${uniq().replace(/[^a-z0-9]/gi, "")}block`;
const blockSlug = `search-test-${blockWord}`;
const postIds: number[] = [];

afterAll(() => {
  for (const id of postIds) {
    sqlite
      .prepare("DELETE FROM search_index WHERE content_type = 'post' AND content_id = ?")
      .run(id);
    sqlite.prepare("DELETE FROM posts WHERE id = ?").run(id);
  }
});

describe("searchContent", () => {
  it("returns the post slug so result links can open /blog/<slug>", async () => {
    const info = sqlite
      .prepare(
        "INSERT INTO posts (title, slug, content, status) VALUES (?, ?, ?, 'published')"
      )
      .run(`Search test ${word}`, slug, `Body mentioning ${word} here.`);
    postIds.push(Number(info.lastInsertRowid));

    const results = await searchContent(word);
    const hit = results.find((r) => r.contentId === postIds[0]);
    expect(hit).toBeDefined();
    expect(hit?.contentType).toBe("post");
    expect(hit?.slug).toBe(slug);
  });

  it("never returns raw content; snippet is plain text from the body (R1)", async () => {
    const blocks = JSON.stringify({
      blocks: [
        { id: "b1", type: "title", data: { text: `Block post ${blockWord}`, level: 1 } },
        {
          id: "b2",
          type: "body",
          data: {
            tiptapJson: JSON.stringify({
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: `Sailing notes mentioning ${blockWord} at length.` },
                  ],
                },
              ],
            }),
          },
        },
      ],
      templateId: "story",
    });
    const info = sqlite
      .prepare(
        "INSERT INTO posts (title, slug, content, status) VALUES (?, ?, ?, 'published')"
      )
      .run(`Block post ${blockWord}`, blockSlug, blocks);
    const id = Number(info.lastInsertRowid);
    postIds.push(id);

    const results = await searchContent(blockWord);
    const hit = results.find((r) => r.contentId === id);
    expect(hit).toBeDefined();
    expect(hit?.slug).toBe(blockSlug);
    // The DTO has no content field at all.
    expect(hit).not.toHaveProperty("content");
    expect(Object.keys(hit ?? {})).not.toContain("rawContent");
    // Snippet is readable text around the match — no JSON structure.
    expect(hit?.snippet).toContain(blockWord);
    expect(hit?.snippet).not.toContain("{");
    expect(hit?.snippet).not.toContain("tiptapJson");
    expect(hit?.snippet).not.toContain("b2");
    // Snippet comes from the body, not just the title repeated (C7).
    expect(hit?.snippet).toContain("Sailing notes");
  });
});

describe("plainTextFromContent", () => {
  it("extracts text from block JSON across block types", () => {
    const content = JSON.stringify({
      blocks: [
        { type: "title", data: { text: "Kyoto in spring" } },
        { type: "quote", data: { text: "Cherry blossoms everywhere" } },
        { type: "quickFacts", data: { facts: [{ label: "Best month", value: "April" }] } },
        { type: "prosCons", data: { pros: ["Great food"], cons: ["Crowds"] } },
        { type: "image", data: { imageUrl: "/x.jpg", caption: "Temple at dawn", alt: "" } },
        { type: "futureThing", data: { secret: "nope", text: "kept" } },
      ],
    });
    const text = plainTextFromContent(content);
    expect(text).toContain("Kyoto in spring");
    expect(text).toContain("Cherry blossoms everywhere");
    expect(text).toContain("Best month: April");
    expect(text).toContain("Great food");
    expect(text).toContain("Temple at dawn");
    expect(text).toContain("kept");
    expect(text).not.toContain("nope");
    expect(text).not.toContain("/x.jpg");
  });

  it("handles legacy TipTap docs and HTML strings", () => {
    const tiptap = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Legacy body text" }] },
      ],
    });
    expect(plainTextFromContent(tiptap)).toBe("Legacy body text");
    expect(plainTextFromContent("<p>Hello <b>world</b></p>")).toBe("Hello world");
    expect(plainTextFromContent("plain words")).toBe("plain words");
    expect(plainTextFromContent("")).toBe("");
    expect(plainTextFromContent('{"unknown":true}')).toBe("");
  });
});

describe("buildSnippet", () => {
  it("windows around the match and truncates the head otherwise", () => {
    const text = `${"filler ".repeat(30)}needle here ${"more ".repeat(30)}`;
    const snippet = buildSnippet(text, "needle");
    expect(snippet).toContain("needle here");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(165);

    expect(buildSnippet("short text", "absent")).toBe("short text");
    expect(buildSnippet("", "x")).toBe("");
  });
});
