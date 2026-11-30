// Round-trip guard for the shared TipTap schema (migration 0042 /
// mobile post builder slice 0).
//
// The phone editor loads the SAME extension set as desktop
// (lib/editor/extensions.ts buildExtensions). If that ever drifts —
// an extension added on one side only — ProseMirror silently drops
// unknown nodes on parse and the next autosave destroys
// desktop-authored content. These fixtures pin every node/mark the
// schema can produce: each must survive parse→serialize unchanged,
// and an unknown node must be rejected (the editor's read-only
// guard signal).

import { describe, it, expect } from "vitest";
import { db } from "@/lib/db";
import { posts } from "@/drizzle/schema";
import {
  isRoundTripStable,
  parseMobilePostContent,
  sanitizeDoc,
} from "@/lib/posts/mobile-content";

const FIXTURES: Record<string, unknown> = {
  "plain paragraph": {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "Hello from the road." }],
      },
    ],
  },
  "headings + alignment": {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2, textAlign: "center" },
        content: [{ type: "text", text: "Lisbon in November" }],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Day one" }],
      },
      {
        type: "paragraph",
        attrs: { textAlign: "right" },
        content: [{ type: "text", text: "Aligned right." }],
      },
    ],
  },
  "marks: bold italic underline strike code": {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "bold", marks: [{ type: "bold" }] },
          { type: "text", text: " italic", marks: [{ type: "italic" }] },
          { type: "text", text: " under", marks: [{ type: "underline" }] },
          { type: "text", text: " strike", marks: [{ type: "strike" }] },
          { type: "text", text: " code", marks: [{ type: "code" }] },
        ],
      },
    ],
  },
  "link mark": {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "the hotel",
            marks: [
              {
                type: "link",
                attrs: {
                  href: "https://example.com/hotel",
                  target: "_blank",
                  rel: "noopener noreferrer nofollow",
                  class: "text-primary underline",
                },
              },
            ],
          },
        ],
      },
    ],
  },
  "text style: color font family size highlight": {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "styled",
            marks: [
              {
                type: "textStyle",
                attrs: {
                  color: "#b91c1c",
                  fontFamily: "Georgia",
                  fontSize: "20px",
                },
              },
              { type: "highlight", attrs: { color: "#fef08a" } },
            ],
          },
        ],
      },
    ],
  },
  "lists nested": {
    type: "doc",
    content: [
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Pastéis de nata" }],
              },
              {
                type: "orderedList",
                attrs: { start: 1 },
                content: [
                  {
                    type: "listItem",
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: "Warm, with cinnamon" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  blockquote: {
    type: "doc",
    content: [
      {
        type: "blockquote",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Travel is the only thing you buy that makes you richer." }],
          },
        ],
      },
    ],
  },
  "code block + hard break": {
    type: "doc",
    content: [
      {
        type: "codeBlock",
        attrs: { language: null },
        content: [{ type: "text", text: "const x = 1;" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "line one" },
          { type: "hardBreak" },
          { type: "text", text: "line two" },
        ],
      },
    ],
  },
  "image node": {
    type: "doc",
    content: [
      {
        type: "image",
        attrs: {
          src: "/api/uploads/itinerary-photos/abcdefghijklmnop-1100.webp",
          alt: "Tram 28 at golden hour",
          title: null,
        },
      },
    ],
  },
  "divider with attrs": {
    type: "doc",
    content: [
      { type: "horizontalRule", attrs: { thickness: 4, colour: "#b91c1c" } },
    ],
  },
  "youtube embed atom": {
    type: "doc",
    content: [{ type: "youtubeEmbed", attrs: { videoId: "dQw4w9WgXcQ" } }],
  },
  "empty doc": { type: "doc", content: [{ type: "paragraph" }] },
};

describe("TipTap round-trip through the shared schema", () => {
  for (const [name, doc] of Object.entries(FIXTURES)) {
    it(`round-trips: ${name}`, () => {
      expect(isRoundTripStable(doc)).toBe(true);
      const clean = sanitizeDoc(doc);
      expect(clean).not.toBeNull();
      // Second pass must be a fixed point.
      expect(isRoundTripStable(clean)).toBe(true);
    });
  }

  it("rejects unknown node types (guard signal)", () => {
    const doc = {
      type: "doc",
      content: [{ type: "mysteryWidget", attrs: { foo: "bar" } }],
    };
    expect(sanitizeDoc(doc)).toBeNull();
    expect(isRoundTripStable(doc)).toBe(false);
  });

  it("rejects unknown marks", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "x", marks: [{ type: "sparkle" }] },
          ],
        },
      ],
    };
    expect(sanitizeDoc(doc)).toBeNull();
  });

  it("every real post in the DB round-trips or is guarded", async () => {
    const rows = await db
      .select({ id: posts.id, content: posts.content })
      .from(posts);
    for (const row of rows) {
      const parsed = parseMobilePostContent(row.content);
      if (parsed.kind === "unsupported") continue; // read-only guard path
      expect(
        isRoundTripStable(parsed.doc),
        `post ${row.id} body doc must round-trip`
      ).toBe(true);
    }
  });
});
