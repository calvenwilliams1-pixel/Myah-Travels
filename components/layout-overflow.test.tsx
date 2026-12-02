// Layout overflow seams (bug hunt pass 3, 2026-12-02 — slice I):
// unbroken strings and non-wrapping control rows pushed content past
// the viewport on 10 surfaces. These assertions pin the in-bounds
// classes/styles on each fixed surface so the fixes cannot silently
// regress. Render-level checks cover the two client-facing renderers;
// the rest are source-level seam pins (same pattern as
// PortalWall.print.test.ts).

import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import path from "path";
import NoticeStrip from "@/components/portal/NoticeStrip";
import PostRenderer from "@/components/editor/renderers/PostRenderer";
import { serializeBodyContent } from "@/lib/editor/body-content";
import type { BlockData, Template } from "@/types/blocks";

const root = path.resolve(__dirname, "..");
const src = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const TEMPLATE: Template = {
  id: "review",
  name: "Review",
  description: "",
  sections: [],
  themeVariant: "minimal",
};

describe("slice I — text overflow stays in bounds", () => {
  it("notice body breaks unbroken words (portal wall B1)", () => {
    render(
      <NoticeStrip
        notices={[
          {
            id: 1,
            title: "Heads up",
            content: "x".repeat(90),
            isPinned: true,
            createdAt: "2026-11-30T12:00:00Z",
          },
        ]}
      />
    );
    const body = screen.getByText("x".repeat(90)).closest("div");
    expect(body?.className).toContain("break-words");
    expect(body?.className).toContain("[overflow-wrap:anywhere]");
    const title = screen.getByText("Heads up");
    expect(title.className).toContain("break-words");
    expect(title.className).toContain("min-w-0");
  });

  it("post body + callout break unbroken words and long URLs (public post B2)", () => {
    const blocks: BlockData[] = [
      {
        id: "b",
        type: "body",
        data: {
          tiptapJson: serializeBodyContent(
            JSON.stringify({
              type: "doc",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "y".repeat(90) }] },
              ],
            })
          ),
        },
      },
      {
        id: "c",
        type: "callout",
        data: { variant: "tip", text: "https://example.com/" + "z".repeat(80) },
      },
    ];
    const html = renderToStaticMarkup(
      React.createElement(PostRenderer, { blocks, template: TEMPLATE })
    );
    // Body prose carries the anywhere break; callout text can shrink.
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).toContain("min-width:0");
  });

  it("globals.css keeps the shared prose overflow rule", () => {
    const css = src("app/globals.css");
    expect(css).toContain(".prose {\n  overflow-wrap: anywhere;\n}");
  });

  it("wall text + itinerary instructions break unbroken strings (B1 siblings)", () => {
    const wall = src("components/portal/WallItemRenderer.tsx");
    expect(wall).toContain(
      'className="text-sm text-gray-800 mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"'
    );
    expect(wall).toContain(
      'className="prose prose-sm max-w-none mt-2 text-gray-800 [overflow-wrap:anywhere]"'
    );
    const itin = src("components/portal/itinerary/ItineraryView.tsx");
    expect(itin).not.toMatch(/whitespace-pre-wrap"(?! break-words)/);
    expect(itin).toContain("whitespace-pre-wrap break-words [overflow-wrap:anywhere] flex-1 min-w-0");
  });

  it("blog index excerpt + title break unbroken strings (B3)", () => {
    const blog = src("app/(public)/blog/page.tsx");
    expect(blog).toContain('className="text-xl font-semibold mb-2 break-words"');
    expect(blog).toContain(
      'className="text-gray-600 text-sm mb-3 break-words [overflow-wrap:anywhere]"'
    );
  });

  it("notepad entries break unbroken tokens on admin + /m + siblings (B9)", () => {
    const admin = src("app/admin/(dashboard)/portals/[id]/notepad/page.tsx");
    expect(admin).toContain(
      'className="text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"'
    );
    expect(admin).toContain('className="flex-1 min-w-0"');
    const mobile = src("components/mobile/NotepadScreen.tsx");
    expect(mobile).not.toMatch(/whitespace-pre-wrap"(?! break-words)/);
    const personNotes = src("components/admin/clients/PersonNotes.tsx");
    expect(personNotes).toContain(
      'className="flex-1 min-w-0 text-sm text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"'
    );
    const personDetail = src("components/mobile/PersonDetail.tsx");
    expect(personDetail).toContain(
      'className="font-sans text-ui-secondary text-ui-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]"'
    );
    const inquiry = src("components/mobile/InquiryDetail.tsx");
    expect(inquiry).not.toMatch(/whitespace-pre-wrap"(?! break-words)/);
  });

  it("client detail contact fields break long emails (B8)", () => {
    const page = src("app/admin/(dashboard)/clients/[id]/page.tsx");
    expect(page).toContain('<p className="min-w-0 break-all"><strong>Email:</strong>');
    expect(page).toContain('className="text-2xl font-semibold break-words"');
  });
});

describe("slice I — control rows wrap inside their cards", () => {
  it("admin posts toolbar wraps; search input can shrink (B4)", () => {
    const page = src("app/admin/(dashboard)/posts/page.tsx");
    expect(page).toContain(
      'className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3"'
    );
    expect(page).toContain('className="flex flex-wrap gap-3 items-center"');
    expect(page).toContain(
      'className="min-w-0 flex-1 basis-40 px-3 py-1.5 border border-gray-300 rounded text-sm"'
    );
  });

  it("QuickFacts editor inputs can shrink so the remove button stays on screen (B5)", () => {
    const editor = src("components/editor/blocks/QuickFactsBlockEditor.tsx");
    expect(editor).toContain(
      'className="flex-1 min-w-0 px-3 py-2 border border-gray-200 rounded text-sm"'
    );
    expect(editor).toContain('className="shrink-0 px-2 text-red-500 text-xs"');
  });

  it("portal wall-item rows wrap; select stays inside the card (B6)", () => {
    const list = src("components/admin/portals/PortalItemsList.tsx");
    expect(list).toContain(
      'className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 border border-gray-200 rounded-lg"'
    );
    expect(list).toContain('className="flex-1 min-w-0 basis-40"');
    expect(list).toContain(
      'className="max-w-full text-xs rounded border border-gray-300 px-1.5 py-1 bg-white disabled:opacity-50"'
    );
  });

  it("person detail header wraps; email breaks; Forget button keeps its size (B7)", () => {
    const page = src("app/admin/(dashboard)/clients/people/[personId]/page.tsx");
    expect(page).toContain(
      'className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3"'
    );
    expect(page).toContain('<p className="text-sm text-gray-500 break-all">{person.email}</p>');
    const button = src("components/admin/clients/ForgetPersonButton.tsx");
    expect(button).toContain('className="shrink-0"');
  });

  it("itinerary section header wraps its actions at phone widths (B10)", () => {
    const editor = src("components/admin/itinerary/SectionEditor.tsx");
    expect(editor).toContain("flex flex-wrap items-start justify-between gap-x-4 gap-y-2");
    expect(editor).toContain('className="flex flex-wrap items-center gap-1"');
    expect(editor).toContain('className="flex-1 min-w-0 basis-48"');
  });
});
