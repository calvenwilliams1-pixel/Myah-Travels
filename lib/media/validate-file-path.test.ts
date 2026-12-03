// @vitest-environment node
// filePath validation on the desktop JSON create paths (Risky fix
// #58, pass4-uploads R8): AddLibraryItem / AddPortalSpecificItem
// accepted any string as filePath, and the uploads route authorizes
// downloads by stored path — so a pasted path to another portal's
// private document re-scoped that file to this portal's members.
//
// Runs against the clone's real site.db like the other suites, with
// uploads pointed at a temp dir; fixtures are hard-deleted after.

import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "file-path-"));
process.env.UPLOADS_DIR = tmpRoot;

let db: typeof import("@/lib/db").db;
let schema: typeof import("@/drizzle/schema");
let eq: typeof import("drizzle-orm").eq;
let normalizeUploadsFilePath: typeof import("@/lib/validation/file-path").normalizeUploadsFilePath;
let validateUploadsFilePath: typeof import("@/lib/media/validate-file-path").validateUploadsFilePath;
let FilePathValidationError: typeof import("@/lib/media/validate-file-path").FilePathValidationError;
let addLibraryItem: typeof import("@/lib/content-library").addLibraryItem;
let updateLibraryItem: typeof import("@/lib/content-library").updateLibraryItem;
let addPortalSpecificItem: typeof import("@/lib/portal-items").addPortalSpecificItem;
let createPortal: typeof import("@/lib/portal").createPortal;

const portalIds: number[] = [];
const libraryIds: number[] = [];
const itemIds: number[] = [];
const docIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function writeFile(rel: string) {
  const full = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "%PDF-1.4 r58 test\n");
}

let portalA: number;
let portalB: number;
const ownDoc = "portal-documents/r58-own-voucher.pdf";
const otherDoc = "portal-documents/r58-other-voucher.pdf";
const orphanDoc = "portal-documents/r58-orphan.pdf";

beforeAll(async () => {
  ({ db } = await import("@/lib/db"));
  schema = await import("@/drizzle/schema");
  ({ eq } = await import("drizzle-orm"));
  ({ normalizeUploadsFilePath } = await import("@/lib/validation/file-path"));
  ({ validateUploadsFilePath, FilePathValidationError } = await import(
    "@/lib/media/validate-file-path"
  ));
  ({ addLibraryItem, updateLibraryItem } = await import("@/lib/content-library"));
  ({ addPortalSpecificItem } = await import("@/lib/portal-items"));
  ({ createPortal } = await import("@/lib/portal"));

  const [a] = await createPortal({ name: `R58 portal A ${uniq()}` });
  const [b] = await createPortal({ name: `R58 portal B ${uniq()}` });
  portalA = a.id;
  portalB = b.id;
  portalIds.push(a.id, b.id);

  for (const rel of [
    "general/r58-legit.pdf",
    "library/r58-guide.pdf",
    "portal/r58-office.doc",
    "portal-wall/r58-wall.pdf",
    "itinerary-photos/r58-photo.webp",
    ownDoc,
    otherDoc,
    orphanDoc,
  ]) {
    writeFile(rel);
  }

  const [own] = await db
    .insert(schema.portalDocuments)
    .values({ portalId: portalA, title: "R58 own", filePath: ownDoc, fileName: "r58-own-voucher.pdf" })
    .returning();
  const [other] = await db
    .insert(schema.portalDocuments)
    .values({ portalId: portalB, title: "R58 other", filePath: otherDoc, fileName: "r58-other-voucher.pdf" })
    .returning();
  docIds.push(own.id, other.id);
});

afterAll(async () => {
  for (const id of itemIds) {
    await db.delete(schema.portalItems).where(eq(schema.portalItems.id, id));
  }
  for (const id of libraryIds) {
    await db.delete(schema.contentLibrary).where(eq(schema.contentLibrary.id, id));
  }
  for (const id of docIds) {
    await db.delete(schema.portalDocuments).where(eq(schema.portalDocuments.id, id));
  }
  for (const id of portalIds) {
    await db.delete(schema.portalItems).where(eq(schema.portalItems.portalId, id));
    await db.delete(schema.portals).where(eq(schema.portals.id, id));
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function expectRejected(promise: Promise<unknown>) {
  await expect(promise).rejects.toBeInstanceOf(FilePathValidationError);
}

describe("normalizeUploadsFilePath (pass4-uploads R8)", () => {
  it("accepts bare and /api/uploads/ prefixed forms, canonicalizing to bare", () => {
    expect(normalizeUploadsFilePath("library/123-guide.pdf")).toBe("library/123-guide.pdf");
    expect(normalizeUploadsFilePath("/api/uploads/library/123-guide.pdf")).toBe("library/123-guide.pdf");
    expect(normalizeUploadsFilePath("  general/x.pdf  ")).toBe("general/x.pdf");
  });

  it("rejects traversal, absolute, backslash, URL and empty shapes", () => {
    expect(normalizeUploadsFilePath("../../data/site.db")).toBeNull();
    expect(normalizeUploadsFilePath("general/../portal-documents/x.pdf")).toBeNull();
    expect(normalizeUploadsFilePath("/etc/passwd")).toBeNull();
    expect(normalizeUploadsFilePath("/api/uploads//etc/passwd")).toBeNull();
    expect(normalizeUploadsFilePath("general\\guide.pdf")).toBeNull();
    expect(normalizeUploadsFilePath("https://example.com/guide.pdf")).toBeNull();
    expect(normalizeUploadsFilePath("")).toBeNull();
    expect(normalizeUploadsFilePath("   ")).toBeNull();
    expect(normalizeUploadsFilePath("general//guide.pdf")).toBeNull();
    expect(normalizeUploadsFilePath("general/guide.pdf/")).toBeNull();
    expect(normalizeUploadsFilePath("./general/guide.pdf")).toBeNull();
    expect(normalizeUploadsFilePath("%2e%2e/site.db")).toBeNull();
    expect(normalizeUploadsFilePath(42)).toBeNull();
    expect(normalizeUploadsFilePath(null)).toBeNull();
    expect(normalizeUploadsFilePath(undefined)).toBeNull();
  });
});

describe("validateUploadsFilePath (pass4-uploads R8)", () => {
  it("accepts existing files in shared/general areas (both scopes)", async () => {
    for (const rel of [
      "general/r58-legit.pdf",
      "library/r58-guide.pdf",
      "portal/r58-office.doc",
      "portal-wall/r58-wall.pdf",
      "itinerary-photos/r58-photo.webp",
    ]) {
      await expect(validateUploadsFilePath(rel, { kind: "library" })).resolves.toBe(rel);
      await expect(
        validateUploadsFilePath(rel, { kind: "portal", portalId: portalA })
      ).resolves.toBe(rel);
    }
  });

  it("canonicalizes the prefixed form", async () => {
    await expect(
      validateUploadsFilePath("/api/uploads/library/r58-guide.pdf", { kind: "library" })
    ).resolves.toBe("library/r58-guide.pdf");
  });

  it("rejects traversal and absolute paths", async () => {
    await expectRejected(validateUploadsFilePath("../../data/site.db", { kind: "library" }));
    await expectRejected(validateUploadsFilePath("/etc/passwd", { kind: "portal", portalId: portalA }));
  });

  it("rejects files that do not exist under the uploads root", async () => {
    await expectRejected(
      validateUploadsFilePath("general/r58-does-not-exist.pdf", { kind: "library" })
    );
    await expectRejected(
      validateUploadsFilePath("general", { kind: "portal", portalId: portalA })
    );
  });

  it("rejects another portal's private document (portal scope)", async () => {
    await expectRejected(
      validateUploadsFilePath(otherDoc, { kind: "portal", portalId: portalA })
    );
    await expectRejected(
      validateUploadsFilePath(`/api/uploads/${otherDoc}`, { kind: "portal", portalId: portalA })
    );
  });

  it("rejects any portal's private document (library scope)", async () => {
    await expectRejected(validateUploadsFilePath(ownDoc, { kind: "library" }));
    await expectRejected(validateUploadsFilePath(otherDoc, { kind: "library" }));
  });

  it("accepts the portal's own private document (portal scope)", async () => {
    await expect(
      validateUploadsFilePath(ownDoc, { kind: "portal", portalId: portalA })
    ).resolves.toBe(ownDoc);
  });

  it("rejects a portal-documents file with no owning row (ownership unprovable)", async () => {
    await expectRejected(validateUploadsFilePath(orphanDoc, { kind: "library" }));
    await expectRejected(
      validateUploadsFilePath(orphanDoc, { kind: "portal", portalId: portalA })
    );
  });
});

describe("lib insert functions enforce filePath (pass4-uploads R8)", () => {
  it("addLibraryItem rejects another portal's document and inserts nothing", async () => {
    const before = await db.select().from(schema.contentLibrary);
    await expectRejected(
      addLibraryItem({ title: `R58 lib cross ${uniq()}`, type: "pdf", filePath: otherDoc })
    );
    const after = await db.select().from(schema.contentLibrary);
    expect(after.length).toBe(before.length);
  });

  it("addLibraryItem rejects traversal and nonexistent paths", async () => {
    await expectRejected(
      addLibraryItem({ title: `R58 lib trav ${uniq()}`, type: "pdf", filePath: "../../data/site.db" })
    );
    await expectRejected(
      addLibraryItem({ title: `R58 lib missing ${uniq()}`, type: "pdf", filePath: "general/nope.pdf" })
    );
  });

  it("addLibraryItem accepts a legit upload path and stores the canonical form", async () => {
    const [row] = await addLibraryItem({
      title: `R58 lib legit ${uniq()}`,
      type: "pdf",
      filePath: "/api/uploads/library/r58-guide.pdf",
    });
    libraryIds.push(row.id);
    expect(row.filePath).toBe("library/r58-guide.pdf");
  });

  it("addLibraryItem without a filePath still works (text items)", async () => {
    const [row] = await addLibraryItem({
      title: `R58 lib text ${uniq()}`,
      type: "text",
      textContent: "hello",
    });
    libraryIds.push(row.id);
    expect(row.filePath).toBeNull();
  });

  it("addPortalSpecificItem rejects another portal's document and inserts nothing", async () => {
    const before = await db
      .select()
      .from(schema.portalItems)
      .where(eq(schema.portalItems.portalId, portalA));
    await expectRejected(
      addPortalSpecificItem(portalA, { title: `R58 cross ${uniq()}`, type: "pdf", filePath: otherDoc })
    );
    const after = await db
      .select()
      .from(schema.portalItems)
      .where(eq(schema.portalItems.portalId, portalA));
    expect(after.length).toBe(before.length);
  });

  it("addPortalSpecificItem accepts own document + legit general paths", async () => {
    const [own] = await addPortalSpecificItem(portalA, {
      title: `R58 own ${uniq()}`,
      type: "pdf",
      filePath: ownDoc,
    });
    itemIds.push(own.id);
    expect(own.filePath).toBe(ownDoc);

    const [general] = await addPortalSpecificItem(portalA, {
      title: `R58 general ${uniq()}`,
      type: "pdf",
      filePath: "portal/r58-office.doc",
    });
    itemIds.push(general.id);
    expect(general.filePath).toBe("portal/r58-office.doc");
  });

  it("updateLibraryItem rejects a bad replacement path and leaves the row unchanged", async () => {
    const [row] = await addLibraryItem({
      title: `R58 lib update ${uniq()}`,
      type: "pdf",
      filePath: "library/r58-guide.pdf",
    });
    libraryIds.push(row.id);
    await expectRejected(updateLibraryItem(row.id, { filePath: otherDoc }));
    const [after] = await db
      .select()
      .from(schema.contentLibrary)
      .where(eq(schema.contentLibrary.id, row.id));
    expect(after.filePath).toBe("library/r58-guide.pdf");
  });

  it("updateLibraryItem accepts a legit replacement path", async () => {
    const [row] = await addLibraryItem({
      title: `R58 lib update ok ${uniq()}`,
      type: "pdf",
      filePath: "library/r58-guide.pdf",
    });
    libraryIds.push(row.id);
    await updateLibraryItem(row.id, { filePath: "general/r58-legit.pdf" });
    const [after] = await db
      .select()
      .from(schema.contentLibrary)
      .where(eq(schema.contentLibrary.id, row.id));
    expect(after.filePath).toBe("general/r58-legit.pdf");
  });
});
