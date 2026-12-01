// BodyForm dirty-guard logic (multi-body plan, 2026-12-01).
// The editor itself is exercised in Playwright E2E (TipTap needs
// a real browser); these tests pin the pure contract: an
// unchanged doc emits the ORIGINAL stored data byte-for-byte
// (open + close sends nothing), a changed doc emits a fresh
// serialized tiptapJson with unknown keys preserved.

import { describe, it, expect } from "vitest";
import { bodyDataForDoc } from "./BodyForm";
import { canonicalDocJson, type TipTapDoc } from "@/lib/posts/mobile-content";
import {
  deserializeBodyContent,
  serializeBodyContent,
} from "@/lib/editor/body-content";

function docWithText(text: string): TipTapDoc {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: text ? [{ type: "text", text }] : [],
      },
    ],
  };
}

describe("bodyDataForDoc", () => {
  const originalData = {
    tiptapJson: serializeBodyContent(JSON.stringify(docWithText("Stored words"))),
    desktopMeta: { keep: true },
  };
  const initialCanonical = canonicalDocJson(docWithText("Stored words"));

  it("unchanged doc returns the original data object verbatim", () => {
    const out = bodyDataForDoc(
      docWithText("Stored words"),
      initialCanonical,
      originalData,
      { ...originalData }
    );
    expect(out).toBe(originalData);
  });

  it("serialization noise (key order, null attrs) is not an edit", () => {
    // Same doc, different key order + an explicit null attr —
    // canonical form must treat it as unchanged.
    const noisy = {
      content: [
        {
          content: [{ text: "Stored words", type: "text" }],
          attrs: { textAlign: null },
          type: "paragraph",
        },
      ],
      type: "doc",
    } as unknown as TipTapDoc;
    const out = bodyDataForDoc(noisy, initialCanonical, originalData, {
      ...originalData,
    });
    expect(out).toBe(originalData);
  });

  it("changed doc emits fresh tiptapJson and preserves unknown keys", () => {
    const out = bodyDataForDoc(
      docWithText("New words"),
      initialCanonical,
      originalData,
      { ...originalData }
    );
    expect(out).not.toBe(originalData);
    expect(out.desktopMeta).toEqual({ keep: true });
    const doc = deserializeBodyContent(out.tiptapJson as string) as TipTapDoc;
    expect(JSON.stringify(doc)).toContain("New words");
  });

  it("empty doc from a fresh section counts as unchanged only vs empty baseline", () => {
    const emptyDoc: TipTapDoc = { type: "doc", content: [{ type: "paragraph" }] };
    const freshData = { tiptapJson: "" };
    const out = bodyDataForDoc(
      emptyDoc,
      canonicalDocJson(emptyDoc),
      freshData,
      { ...freshData }
    );
    expect(out).toBe(freshData);
  });
});

describe("canonicalDocJson", () => {
  it("is key-order insensitive and drops null attrs", () => {
    const a = { type: "doc", content: [{ type: "paragraph", attrs: { x: null } }] };
    const b = { content: [{ type: "paragraph" }], type: "doc" };
    expect(canonicalDocJson(a)).toBe(canonicalDocJson(b));
  });

  it("distinguishes real content changes", () => {
    expect(canonicalDocJson(docWithText("a"))).not.toBe(
      canonicalDocJson(docWithText("b"))
    );
  });
});
