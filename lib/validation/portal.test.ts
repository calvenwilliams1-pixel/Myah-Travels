import { describe, expect, it } from "vitest";
import { AddLibraryItemSchema, AddPortalSpecificItemSchema } from "./portal";

describe("AddPortalSpecificItemSchema displayMode (parity pass)", () => {
  const base = { title: "Note", type: "text" as const };

  it("accepts card and full", () => {
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "card" }).success).toBe(true);
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "full" }).success).toBe(true);
  });

  it("accepts an omitted displayMode (per-type default applies)", () => {
    expect(AddPortalSpecificItemSchema.safeParse(base).success).toBe(true);
  });

  it("rejects unknown display modes", () => {
    expect(AddPortalSpecificItemSchema.safeParse({ ...base, displayMode: "wide" }).success).toBe(false);
  });
});


describe("filePath validation (pass4-uploads R8)", () => {
  const libBase = { title: "Guide", type: "pdf" as const };
  const wallBase = { title: "Guide", type: "pdf" as const };

  it("accepts a bare uploads path (what the upload pipelines store)", () => {
    const parsed = AddLibraryItemSchema.safeParse({ ...libBase, filePath: "library/123-guide.pdf" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.filePath).toBe("library/123-guide.pdf");
  });

  it("canonicalizes the /api/uploads/ prefixed form to the bare path", () => {
    const parsed = AddPortalSpecificItemSchema.safeParse({
      ...wallBase,
      filePath: "/api/uploads/portal/123-guide.doc",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.filePath).toBe("portal/123-guide.doc");
  });

  it("accepts an omitted filePath (text items)", () => {
    expect(AddLibraryItemSchema.safeParse(libBase).success).toBe(true);
    expect(AddPortalSpecificItemSchema.safeParse(wallBase).success).toBe(true);
  });

  it("rejects traversal", () => {
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "../../data/site.db" }).success).toBe(false);
    expect(AddPortalSpecificItemSchema.safeParse({ ...wallBase, filePath: "general/../portal-documents/x.pdf" }).success).toBe(false);
  });

  it("rejects absolute paths", () => {
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "/etc/passwd" }).success).toBe(false);
    expect(AddPortalSpecificItemSchema.safeParse({ ...wallBase, filePath: "/api/uploads//etc/passwd" }).success).toBe(false);
  });

  it("rejects backslashes, URLs and empty/whitespace", () => {
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "general\\guide.pdf" }).success).toBe(false);
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "https://example.com/guide.pdf" }).success).toBe(false);
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "" }).success).toBe(false);
    expect(AddLibraryItemSchema.safeParse({ ...libBase, filePath: "   " }).success).toBe(false);
  });
});
