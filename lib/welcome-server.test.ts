// @vitest-environment node
// Welcome server core tests (welcome editor, 2026-11-30).
// Runs against the clone's real site.db like the other suites.
// The welcome settings rows are snapshotted before and restored
// exactly after — they are real content, not fixtures.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// lib/settings wraps getAllSettings in React cache(), which only
// exists in the RSC runtime — identity-mock it for tests.
vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});
import { existsSync, readFileSync, unlinkSync } from "fs";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  certifications,
  itineraryDays,
  itinerarySections,
  itinerarySegments,
  itineraries,
  media,
  portalItems,
  portals,
  settings,
} from "@/drizzle/schema";
import { createPortal } from "@/lib/portal";
import { createItinerary, createSection } from "@/lib/itineraries";
import { addCertification, setMultipleSettings } from "@/lib/settings";
import {
  getWelcomeState,
  isPublicCertificationFile,
  isPublicSettingsFile,
  isWelcomePhotoAllowed,
  saveWelcome,
  welcomeBaseHash,
  WelcomeValidationError,
} from "./welcome-server";
import { EMPTY_WELCOME, type WelcomeContent } from "./welcome";
import { processItineraryPhoto, resolvePhoto } from "./itinerary-photos";
import { createSegmentComposite, parseCreateSegment } from "./mobile-api/index";

const PNG_BYTES = readFileSync(path.join(process.cwd(), "public/icons/icon-192.png"));
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let savedRows: { key: string; value: string | null; updatedAt: string | null }[] = [];
const portalIds: number[] = [];
const itineraryIds: number[] = [];
const segmentIds: number[] = [];
const mediaIds: number[] = [];
const photoFiles: string[] = [];
const testKeys: string[] = [];

function tx<T>(fn: (tx: any) => T): T {
  return db.transaction(fn, { behavior: "immediate" });
}

async function snapshotWelcome() {
  savedRows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, ["welcome_template", "welcome_content"]));
}

async function restoreWelcome() {
  await db
    .delete(settings)
    .where(inArray(settings.key, ["welcome_template", "welcome_content"]));
  for (const row of savedRows) {
    await db.insert(settings).values(row);
  }
}

beforeAll(async () => {
  await snapshotWelcome();
});

afterAll(async () => {
  await restoreWelcome();
  for (const id of segmentIds) {
    await db.delete(itinerarySegments).where(eq(itinerarySegments.id, id));
  }
  for (const id of itineraryIds) {
    const sections = await db
      .select({ id: itinerarySections.id })
      .from(itinerarySections)
      .where(eq(itinerarySections.itineraryId, id));
    for (const s of sections) {
      await db.delete(itineraryDays).where(eq(itineraryDays.sectionId, s.id));
    }
    await db.delete(itinerarySections).where(eq(itinerarySections.itineraryId, id));
    await db.delete(itineraries).where(eq(itineraries.id, id));
  }
  for (const id of portalIds) {
    await db.delete(portalItems).where(eq(portalItems.portalId, id));
    await db.delete(portals).where(eq(portals.id, id));
  }
  for (const id of mediaIds) {
    await db.delete(media).where(eq(media.id, id));
  }
  for (const key of testKeys) {
    await db.delete(settings).where(eq(settings.key, key));
  }
  for (const f of photoFiles) {
    try {
      unlinkSync(f);
    } catch {
      // already gone
    }
  }
});

function content(over: Partial<WelcomeContent> = {}): WelcomeContent {
  return {
    photo: "",
    photoFocal: "center",
    heading: "Hello",
    text: "Words.",
    buttonLabel: "Plan a trip",
    buttonHref: "/contact",
    ...over,
  };
}

describe("saveWelcome + getWelcomeState", () => {
  it("writes both keys and reads them back normalized", () => {
    const res = saveWelcome({
      template: "split",
      content: content({ heading: "  Padded heading  ", text: "Line one\r\nLine two" }),
    });
    const state = getWelcomeState();
    expect(state.template).toBe("split");
    expect(state.content.heading).toBe("Padded heading");
    expect(state.content.text).toBe("Line one\nLine two");
    expect(state.baseHash).toBe(res.baseHash);
    expect(state.updatedAt).toBe(res.updatedAt);
  });

  it("rejects over-cap text with field errors and writes nothing", () => {
    const before = getWelcomeState();
    let caught: unknown = null;
    try {
      saveWelcome({ template: "banner", content: content({ heading: "x".repeat(201) }) });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(WelcomeValidationError);
    expect((caught as WelcomeValidationError).fields.heading).toBeTruthy();
    expect(getWelcomeState().baseHash).toBe(before.baseHash);
  });

  it("rejects a javascript: button link", () => {
    let caught: unknown = null;
    try {
      saveWelcome({ template: "banner", content: content({ buttonHref: "javascript:alert(1)" }) });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(WelcomeValidationError);
    expect((caught as WelcomeValidationError).fields.buttonHref).toBeTruthy();
  });
});

describe("welcomeBaseHash", () => {
  it("is stable for the same document and changes with any field", () => {
    const a = welcomeBaseHash("banner", content());
    const b = welcomeBaseHash("banner", { ...content() });
    expect(a).toBe(b);
    expect(welcomeBaseHash("overlay", content())).not.toBe(a);
    expect(welcomeBaseHash("banner", content({ heading: "Other" }))).not.toBe(a);
    expect(welcomeBaseHash("banner", content({ photo: "/images/x.jpg" }))).not.toBe(a);
  });
});

describe("setMultipleSettings atomicity", () => {
  it("rolls back the first key when the second write fails", async () => {
    const good = `welcome-test-good-${uniq()}`;
    const bad = `welcome-test-bad-${uniq()}`;
    testKeys.push(good, bad);
    await expect(
      setMultipleSettings({ [good]: "x", [bad]: {} as unknown as string })
    ).rejects.toThrow();
    const rows = await db.select().from(settings).where(eq(settings.key, good));
    expect(rows.length).toBe(0);
  });
});

describe("isPublicSettingsFile", () => {
  it("serves the current welcome photo and nothing else", async () => {
    saveWelcome({
      template: "banner",
      content: content({ photo: "/api/uploads/welcome/hero-test.jpg" }),
    });
    expect(await isPublicSettingsFile("welcome/hero-test.jpg")).toBe(true);
    expect(await isPublicSettingsFile("welcome/other.jpg")).toBe(false);
    expect(await isPublicSettingsFile("welcome/hero-test.jpg/extra")).toBe(false);
    expect(await isPublicSettingsFile("../welcome/hero-test.jpg")).toBe(false);
    expect(await isPublicSettingsFile("welcome\\hero-test.jpg")).toBe(false);
    expect(await isPublicSettingsFile("/welcome/hero-test.jpg")).toBe(false);
    expect(await isPublicSettingsFile("")).toBe(false);
  });

  it("serves itinerary variants of the current hero, not siblings", async () => {
    saveWelcome({
      template: "banner",
      content: content({ photo: "/api/uploads/itinerary-photos/abcdefghijklmnop.webp" }),
    });
    expect(await isPublicSettingsFile("itinerary-photos/abcdefghijklmnop.webp")).toBe(true);
    expect(await isPublicSettingsFile("itinerary-photos/abcdefghijklmnop-2400.webp")).toBe(true);
    expect(await isPublicSettingsFile("itinerary-photos/abcdefghijklmnop-1100.webp")).toBe(true);
    expect(await isPublicSettingsFile("itinerary-photos/abcdefghijklmnop-320.webp")).toBe(true);
    expect(await isPublicSettingsFile("itinerary-photos/qrstuvwxyzabcdef.webp")).toBe(false);
  });

  it("stops serving the old photo after a replace, and fails closed on garbage", async () => {
    saveWelcome({
      template: "banner",
      content: content({ photo: "/api/uploads/welcome/new-hero.jpg" }),
    });
    expect(await isPublicSettingsFile("welcome/hero-test.jpg")).toBe(false);
    expect(await isPublicSettingsFile("welcome/new-hero.jpg")).toBe(true);

    await db
      .insert(settings)
      .values({ key: "welcome_content", value: "not json{" })
      .onConflictDoUpdate({ target: settings.key, set: { value: "not json{" } });
    expect(await isPublicSettingsFile("welcome/new-hero.jpg")).toBe(false);
  });

  it("does not treat a static /images photo as an uploads file", async () => {
    saveWelcome({
      template: "banner",
      content: content({ photo: "/images/welcome-banner.jpg" }),
    });
    expect(await isPublicSettingsFile("welcome-banner.jpg")).toBe(false);
    expect(await isPublicSettingsFile("images/welcome-banner.jpg")).toBe(false);
  });
});

// Settings surface P1 (2026-11-30): logo_path joins the registry
// with its own plain-string extractor. The logo row is
// snapshotted and restored exactly.
describe("isPublicSettingsFile — logo_path", () => {
  let savedLogo: { key: string; value: string | null; updatedAt: string | null }[] = [];

  beforeAll(async () => {
    savedLogo = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "logo_path"));
  });

  afterAll(async () => {
    await db.delete(settings).where(eq(settings.key, "logo_path"));
    for (const row of savedLogo) {
      await db.insert(settings).values(row);
    }
  });

  async function setLogo(value: string) {
    await db
      .insert(settings)
      .values({ key: "logo_path", value })
      .onConflictDoUpdate({ target: settings.key, set: { value } });
  }

  it("serves the current logo (full form) and nothing else", async () => {
    await setLogo("/api/uploads/brand/logo-test.webp");
    expect(await isPublicSettingsFile("brand/logo-test.webp")).toBe(true);
    expect(await isPublicSettingsFile("brand/other.webp")).toBe(false);
    expect(await isPublicSettingsFile("brand/logo-test.webp/extra")).toBe(false);
  });

  it("serves a logo stored in the bare media-library form", async () => {
    await setLogo("general/1234-logo.webp");
    expect(await isPublicSettingsFile("general/1234-logo.webp")).toBe(true);
    expect(await isPublicSettingsFile("general/9999-logo.webp")).toBe(false);
  });

  it("serves a logo stored in the stale /uploads/ form", async () => {
    await setLogo("/uploads/general/logo.webp");
    expect(await isPublicSettingsFile("general/logo.webp")).toBe(true);
  });

  it("stops serving the logo once cleared", async () => {
    await setLogo("/api/uploads/brand/logo-test.webp");
    expect(await isPublicSettingsFile("brand/logo-test.webp")).toBe(true);
    await setLogo("");
    expect(await isPublicSettingsFile("brand/logo-test.webp")).toBe(false);
  });

  it("does not let a JSON-valued logo_path smuggle a path in", async () => {
    // The raw extractor treats the whole value as one path; the
    // JSON inside must not be parsed into a match.
    await setLogo('{"photo":"/api/uploads/brand/smuggled.webp"}');
    expect(await isPublicSettingsFile("brand/smuggled.webp")).toBe(false);
  });

  it("fails closed on traversal, backslashes, and external URLs", async () => {
    await setLogo("/api/uploads/../brand/logo.webp");
    expect(await isPublicSettingsFile("brand/logo.webp")).toBe(false);
    await setLogo("https://evil.example/logo.webp");
    expect(await isPublicSettingsFile("logo.webp")).toBe(false);
    await setLogo("brand\\logo.webp");
    expect(await isPublicSettingsFile("brand/logo.webp")).toBe(false);
  });

  it("keeps serving the welcome photo alongside the logo", async () => {
    saveWelcome({
      template: "banner",
      content: content({ photo: "/api/uploads/welcome/hero-test.jpg" }),
    });
    await setLogo("/api/uploads/brand/logo-test.webp");
    expect(await isPublicSettingsFile("welcome/hero-test.jpg")).toBe(true);
    expect(await isPublicSettingsFile("brand/logo-test.webp")).toBe(true);
  });
});

describe("photo pipeline + allowlist", () => {
  it("processItineraryPhoto writes the 2400 variant and resolvePhoto offers it", async () => {
    const out = await processItineraryPhoto(PNG_BYTES, "hero.png", { kind: "welcome" });
    const abs = path.join(process.cwd(), "data", "uploads", out.path);
    const largeAbs = abs.replace(/\.webp$/, "-2400.webp");
    photoFiles.push(abs, largeAbs, abs.replace(/\.webp$/, "-1100.webp"), abs.replace(/\.webp$/, "-320.webp"));
    expect(existsSync(largeAbs)).toBe(true);
    const resolved = resolvePhoto(out.path);
    expect(resolved?.srcSet).toContain("2400w");

    const rows = await db.select().from(media).where(eq(media.filePath, out.path));
    expect(rows.length).toBe(1);
    expect(rows[0].category).toBe("homepage");
    mediaIds.push(rows[0].id);

    // Unreferenced media row → allowed as the public hero.
    expect(await isWelcomePhotoAllowed(`/api/uploads/${out.path}`)).toBe(true);

    // Attach it to a segment → no longer allowed.
    const [portal] = await createPortal({ name: `Welcome test ${uniq()}` });
    portalIds.push(portal.id);
    const itinRows = await createItinerary(portal.id, "Welcome test trip");
    const itinerary = itinRows[0];
    itineraryIds.push(itinerary.id);
    await createSection(itinerary.id, {
      title: "Main",
      startDate: "2027-03-04",
      endDate: "2027-03-10",
    });
    const input = parseCreateSegment({
      date: "2027-03-04",
      type: "activity",
      title: "Beach day",
      imagePath: out.path,
    });
    const segRes = tx((t) => createSegmentComposite(t, itinerary.id, input));
    const seg = (segRes.payload as { segment: { id: number } }).segment;
    segmentIds.push(seg.id);
    expect(await isWelcomePhotoAllowed(`/api/uploads/${out.path}`)).toBe(false);
  });

  it("rejects wall-referenced files, unknown files, and external URLs", async () => {
    expect(await isWelcomePhotoAllowed("")).toBe(true);
    expect(await isWelcomePhotoAllowed("/images/welcome-banner.jpg")).toBe(true);
    expect(await isWelcomePhotoAllowed("/images/../secret.jpg")).toBe(false);
    expect(await isWelcomePhotoAllowed("https://example.com/x.jpg")).toBe(false);
    expect(
      await isWelcomePhotoAllowed("/api/uploads/itinerary-photos/doesnotexist1234.webp")
    ).toBe(false);

    const out = await processItineraryPhoto(PNG_BYTES, "wall.png", { kind: "segment:other" });
    const abs = path.join(process.cwd(), "data", "uploads", out.path);
    photoFiles.push(abs, abs.replace(/\.webp$/, "-2400.webp"), abs.replace(/\.webp$/, "-1100.webp"), abs.replace(/\.webp$/, "-320.webp"));
    const rows = await db.select().from(media).where(eq(media.filePath, out.path));
    mediaIds.push(rows[0].id);
    expect(await isWelcomePhotoAllowed(`/api/uploads/${out.path}`)).toBe(true);

    const [portal] = await createPortal({ name: `Welcome wall test ${uniq()}` });
    portalIds.push(portal.id);
    await db.insert(portalItems).values({ portalId: portal.id, filePath: out.path });
    expect(await isWelcomePhotoAllowed(`/api/uploads/${out.path}`)).toBe(false);
  });
});

describe("empty state", () => {
  it("getWelcomeState falls back to banner + blanks with no rows", async () => {
    await db
      .delete(settings)
      .where(inArray(settings.key, ["welcome_template", "welcome_content"]));
    const state = getWelcomeState();
    expect(state.template).toBe("banner");
    expect(state.content).toEqual(EMPTY_WELCOME);
    expect(state.updatedAt).toBeNull();
  });
});

describe("isPublicCertificationFile (parity pass, 2026-12-01)", () => {
  it("serves certification images publicly, nothing else", async () => {
    const [cert] = await addCertification({
      title: `Parity test cert ${uniq()}`,
      imagePath: "/api/uploads/certs/parity-test-badge.png",
    });
    try {
      expect(await isPublicCertificationFile("certs/parity-test-badge.png")).toBe(true);
      expect(await isPublicCertificationFile("certs/other.png")).toBe(false);
      expect(await isPublicCertificationFile("../certs/parity-test-badge.png")).toBe(false);
      expect(await isPublicCertificationFile("")).toBe(false);
    } finally {
      // Hard-delete the fixture row (deleteCertification soft-deletes).
      db.delete(certifications).where(eq(certifications.id, cert.id)).run();
    }
  });
});
