// @vitest-environment node
// Phone settings API composites (settings surface, 2026-11-30).
// Runs against the clone's real site.db; every group key is
// snapshotted and restored exactly.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// lib/settings wraps getAllSettings in React cache(), which only
// exists in the RSC runtime — identity-mock it for tests.
vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});
import { randomUUID } from "crypto";
import { inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { idempotencyKeys, settings } from "@/drizzle/schema";
import { MobileApiError, withIdempotency } from "./index";
import {
  getSettingsGroupForMobile,
  parseSettingsPatch,
  patchSettingsComposite,
  type SettingsPatchInput,
} from "./settings";
import type { SettingsGroup } from "@/lib/settings/groups";
import { setMultipleSettings, setSetting } from "@/lib/settings";

const ALL_KEYS = [
  "site_name",
  "tagline",
  "primary_color",
  "accent_color",
  "font_pairing",
  "instagram_url",
  "youtube_url",
  "footer_text",
  "logo_path",
  "admin_email",
  "font_family",
  "secondary_color",
  "tiktok_url",
  "facebook_url",
  "welcome_content",
  "portal_install_label",
];

let savedRows: { key: string; value: string | null; updatedAt: string | null }[] = [];

beforeAll(async () => {
  savedRows = await db.select().from(settings).where(inArray(settings.key, ALL_KEYS));
});

afterAll(async () => {
  await db.delete(settings).where(inArray(settings.key, ALL_KEYS));
  for (const row of savedRows) {
    await db.insert(settings).values(row);
  }
  await db
    .delete(idempotencyKeys)
    .where(like(idempotencyKeys.endpoint, "%/settings/%"));
});

async function setRaw(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}

async function rawOf(key: string): Promise<string | null> {
  const rows = await db.select().from(settings).where(inArray(settings.key, [key]));
  return rows[0]?.value ?? null;
}

function patch(
  group: SettingsGroup,
  input: SettingsPatchInput,
  key = randomUUID(),
  resolvedLogoPath?: string
) {
  return withIdempotency({
    key,
    endpoint: `PATCH /api/m/settings/${group}`,
    userId: 2,
    body: input,
    execute: (tx) => patchSettingsComposite(tx, group, input, 2, resolvedLogoPath),
  });
}

describe("parseSettingsPatch", () => {
  it("accepts each group's body", () => {
    expect(parseSettingsPatch("identity", { baseHash: "x", site_name: "Hi" })).toBeTruthy();
    expect(parseSettingsPatch("colours", { baseHash: "x", palette: "Coastal" })).toBeTruthy();
    expect(parseSettingsPatch("fonts", { baseHash: "x", pairing: "b" })).toBeTruthy();
    expect(parseSettingsPatch("links", { baseHash: "x", instagram: "@a" })).toBeTruthy();
    expect(
      parseSettingsPatch("links", { baseHash: "x", tiktok: "@a", facebook: "mycal.travels" })
    ).toBeTruthy();
    expect(parseSettingsPatch("logo", { baseHash: "x", mediaId: null })).toBeTruthy();
    expect(
      parseSettingsPatch("portal", { baseHash: "x", portal_install_label: "Save my trip" })
    ).toBeTruthy();
  });

  it("rejects stray keys, empty patches, and wrong shapes with 400", () => {
    for (const [group, bad] of [
      ["identity", { baseHash: "x", site_name: "Hi", admin_email: "a@b.c" }],
      ["identity", { baseHash: "x" }],
      ["identity", { baseHash: "x", welcome_content: "{}" }],
      ["identity", { baseHash: "x", __proto__: {} }],
      ["identity", { baseHash: "x", site_name: "Hi", portal_install_label: "Save" }],
      ["colours", { baseHash: "x", primary_color: "#123456" }],
      ["colours", { baseHash: "x", palette: "Coastal", accent_color: "#123456" }],
      ["fonts", { baseHash: "x", font_family: "Inter" }],
      ["logo", { baseHash: "x", logo_path: "/api/uploads/x.webp" }],
      ["logo", { baseHash: "x", mediaId: "3" }],
      ["logo", { baseHash: "x", mediaId: -1 }],
      ["portal", { baseHash: "x", site_name: "Hi" }],
      ["portal", { baseHash: "x" }],
      ["portal", { baseHash: "x", portal_install_label: "" }],
      ["portal", { baseHash: "x", portal_install_label: "   " }],
      ["portal", { baseHash: "x", portal_install_label: "x".repeat(61) }],
    ] as [SettingsGroup, unknown][]) {
      let caught: unknown = null;
      try {
        parseSettingsPatch(group, bad);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(MobileApiError);
      expect((caught as MobileApiError).status).toBe(400);
    }
  });
});

describe("identity group", () => {
  it("saves, returns the new hash, and reports previous", async () => {
    await setRaw({ site_name: "Old Name", tagline: "Old tagline" });
    const before = getSettingsGroupForMobile("identity");
    const res = patch("identity", {
      baseHash: before.hash,
      site_name: "New Name",
    });
    expect(res.status).toBe(200);
    const payload = res.payload as {
      values: Record<string, string>;
      hash: string;
      changed: string[];
      previous: Record<string, string>;
    };
    expect(payload.values.site_name).toBe("New Name");
    expect(payload.values.tagline).toBe("Old tagline");
    expect(payload.changed).toEqual(["site_name"]);
    expect(payload.previous.site_name).toBe("Old Name");
    expect(payload.hash).not.toBe(before.hash);
    expect(await rawOf("site_name")).toBe("New Name");
    // Untouched key not rewritten.
    expect(await rawOf("tagline")).toBe("Old tagline");
  });

  it("409s on a stale hash and writes nothing", async () => {
    await setRaw({ site_name: "Keep Me" });
    const res = patch("identity", { baseHash: "stale", site_name: "Clobber" });
    expect(res.status).toBe(409);
    const payload = res.payload as { conflict: boolean; latest: { values: Record<string, string> } };
    expect(payload.conflict).toBe(true);
    expect(payload.latest.values.site_name).toBe("Keep Me");
    expect(await rawOf("site_name")).toBe("Keep Me");
  });

  it("no-op PATCH leaves the table byte-identical", async () => {
    await setRaw({ site_name: "Same", tagline: "Same tagline" });
    const before = getSettingsGroupForMobile("identity");
    const res = patch("identity", {
      baseHash: before.hash,
      site_name: "Same",
      tagline: "Same tagline",
    });
    expect(res.status).toBe(200);
    const payload = res.payload as { changed: string[]; hash: string };
    expect(payload.changed).toEqual([]);
    expect(payload.hash).toBe(before.hash);
  });

  it("validates only the fields sent (over-cap legacy tagline doesn't block)", async () => {
    await setRaw({ site_name: "Fine", tagline: "x".repeat(300) });
    const before = getSettingsGroupForMobile("identity");
    const res = patch("identity", { baseHash: before.hash, site_name: "Still Fine" });
    expect(res.status).toBe(200);
    expect(await rawOf("tagline")).toBe("x".repeat(300));
  });

  it("400s with field names on over-cap and blank name", async () => {
    const before = getSettingsGroupForMobile("identity");
    for (const input of [
      { baseHash: before.hash, site_name: "a".repeat(41) },
      { baseHash: before.hash, site_name: "   " },
      { baseHash: before.hash, tagline: "x".repeat(141) },
    ]) {
      let caught: unknown = null;
      try {
        patch("identity", input);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(MobileApiError);
      expect((caught as MobileApiError).status).toBe(400);
      expect((caught as MobileApiError).fields).toBeTruthy();
    }
  });
});

describe("colours group", () => {
  it("round-trips every palette", async () => {
    for (const name of ["Coastal", "Desert", "Alpine", "Editorial", "Tropical", "Minimal"]) {
      const before = getSettingsGroupForMobile("colours");
      const res = patch("colours", { baseHash: before.hash, palette: name });
      expect(res.status).toBe(200);
      const after = getSettingsGroupForMobile("colours");
      expect(after.values.palette).toBe(name);
    }
  });

  it("picking the current palette is a no-op (case-insensitive)", async () => {
    await setRaw({ primary_color: "#374151", accent_color: "#2563eb" });
    const before = getSettingsGroupForMobile("colours");
    expect(before.values.palette).toBe("Minimal");
    const res = patch("colours", { baseHash: before.hash, palette: "Minimal" });
    expect(res.status).toBe(200);
    expect((res.payload as { changed: string[] }).changed).toEqual([]);
    // Lowercase stored value untouched byte-for-byte.
    expect(await rawOf("accent_color")).toBe("#2563eb");
  });

  it("a desktop freeform colour survives a phone name save", async () => {
    await setRaw({ primary_color: "#123456", accent_color: "#abcdef" });
    const idBefore = getSettingsGroupForMobile("identity");
    patch("identity", { baseHash: idBefore.hash, site_name: "Renamed" });
    expect(await rawOf("primary_color")).toBe("#123456");
    expect(await rawOf("accent_color")).toBe("#abcdef");
    expect(getSettingsGroupForMobile("colours").values.palette).toBe("custom");
  });

  it("400s on an unknown palette", async () => {
    const before = getSettingsGroupForMobile("colours");
    let caught: unknown = null;
    try {
      patch("colours", { baseHash: before.hash, palette: "Neon" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).status).toBe(400);
  });

  it("stores palette hexes in canonical lowercase", async () => {
    await setRaw({ primary_color: "#123456", accent_color: "#abcdef" });
    const before = getSettingsGroupForMobile("colours");
    const res = patch("colours", { baseHash: before.hash, palette: "Coastal" });
    expect(res.status).toBe(200);
    expect(await rawOf("primary_color")).toBe("#0077b6");
    expect(await rawOf("accent_color")).toBe("#ffb703");
  });

  it("survives a desktop-style case flip without a spurious 409 (pass2 R4)", async () => {
    // Phone palette pick stored uppercase (legacy); phone holds hash H.
    await setRaw({ primary_color: "#0077B6", accent_color: "#FFB703" });
    const before = getSettingsGroupForMobile("colours");
    // A desktop colour-input save rewrites the same colours lowercase.
    await setRaw({ primary_color: "#0077b6", accent_color: "#ffb703" });
    const res = patch("colours", { baseHash: before.hash, palette: "Desert" });
    expect(res.status).toBe(200);
    expect(await rawOf("primary_color")).toBe("#8b5e3c");
    expect(await rawOf("accent_color")).toBe("#ff7043");
  });

  it("still 409s when the colour really changed under a stale hash", async () => {
    await setRaw({ primary_color: "#0077B6", accent_color: "#FFB703" });
    const before = getSettingsGroupForMobile("colours");
    await setRaw({ primary_color: "#1B4332", accent_color: "#4CAF50" });
    const res = patch("colours", { baseHash: before.hash, palette: "Desert" });
    expect(res.status).toBe(409);
  });

  it("desktop settings writes store canonical lowercase, other keys byte-exact", async () => {
    await setMultipleSettings({
      primary_color: "#0077B6",
      accent_color: "#FFB703",
      secondary_color: "#E8B84B",
      footer_text: "#ABCDEF",
    });
    expect(await rawOf("primary_color")).toBe("#0077b6");
    expect(await rawOf("accent_color")).toBe("#ffb703");
    expect(await rawOf("secondary_color")).toBe("#e8b84b");
    expect(await rawOf("footer_text")).toBe("#ABCDEF");
    await setSetting("accent_color", "#2563EB");
    expect(await rawOf("accent_color")).toBe("#2563eb");
  });
});

describe("fonts group", () => {
  it("saves a pairing and rejects unknown ids", async () => {
    const before = getSettingsGroupForMobile("fonts");
    const res = patch("fonts", { baseHash: before.hash, pairing: "d" });
    expect(res.status).toBe(200);
    expect(getSettingsGroupForMobile("fonts").values.pairing).toBe("d");

    const after = getSettingsGroupForMobile("fonts");
    let caught: unknown = null;
    try {
      patch("fonts", { baseHash: after.hash, pairing: "z" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).status).toBe(400);
    expect(await rawOf("font_pairing")).toBe("d");
  });

  it("reads an invalid stored pairing as Classic without rewriting", async () => {
    await setRaw({ font_pairing: "z" });
    expect(getSettingsGroupForMobile("fonts").values.pairing).toBe("a");
    expect(await rawOf("font_pairing")).toBe("z");
  });
});

describe("links group", () => {
  it("normalizes handles and stores canonical URLs", async () => {
    const before = getSettingsGroupForMobile("links");
    const res = patch("links", {
      baseHash: before.hash,
      instagram: "@mycaltravels",
      youtube: "youtube.com/@mycaltravels",
    });
    expect(res.status).toBe(200);
    expect(await rawOf("instagram_url")).toBe("https://www.instagram.com/mycaltravels");
    expect(await rawOf("youtube_url")).toBe("https://youtube.com/@mycaltravels");
  });

  it("clears a link on blank and leaves unsent links alone", async () => {
    await setRaw({ tiktok_url: "https://www.tiktok.com/@mycal.travels", facebook_url: "" });
    const before = getSettingsGroupForMobile("links");
    patch("links", { baseHash: before.hash, instagram: "" });
    expect(await rawOf("instagram_url")).toBe("");
    expect(await rawOf("tiktok_url")).toBe("https://www.tiktok.com/@mycal.travels");
  });

  it("normalizes and stores tiktok + facebook like the desktop", async () => {
    const before = getSettingsGroupForMobile("links");
    const res = patch("links", {
      baseHash: before.hash,
      tiktok: "@mycal.travels",
      facebook: "facebook.com/mycal.travels",
    });
    expect(res.status).toBe(200);
    expect(await rawOf("tiktok_url")).toBe("https://www.tiktok.com/@mycal.travels");
    expect(await rawOf("facebook_url")).toBe("https://www.facebook.com/mycal.travels");
    const values = getSettingsGroupForMobile("links").values;
    expect(values.tiktok).toBe("https://www.tiktok.com/@mycal.travels");
    expect(values.facebook).toBe("https://www.facebook.com/mycal.travels");
  });

  it("400s on a javascript: link", async () => {
    const before = getSettingsGroupForMobile("links");
    let caught: unknown = null;
    try {
      patch("links", { baseHash: before.hash, instagram: "javascript:alert(1)" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).status).toBe(400);
  });
});

describe("logo group", () => {
  it("sets and clears via the resolved path", async () => {
    const before = getSettingsGroupForMobile("logo");
    const res = patch(
      "logo",
      { baseHash: before.hash, mediaId: 42 },
      randomUUID(),
      "/api/uploads/brand/logo-abc.webp"
    );
    expect(res.status).toBe(200);
    expect(await rawOf("logo_path")).toBe("/api/uploads/brand/logo-abc.webp");

    const after = getSettingsGroupForMobile("logo");
    patch("logo", { baseHash: after.hash, mediaId: null }, randomUUID(), "");
    expect(await rawOf("logo_path")).toBe("");
  });
});

describe("portal group", () => {
  it("round-trips portal_install_label and touches nothing else", async () => {
    await setRaw({ site_name: "Untouched", portal_install_label: "Old label" });
    const before = getSettingsGroupForMobile("portal");
    expect(before.values.portal_install_label).toBe("Old label");
    const res = patch("portal", {
      baseHash: before.hash,
      portal_install_label: "Keep this trip on your phone",
    });
    expect(res.status).toBe(200);
    const payload = res.payload as {
      values: Record<string, string>;
      changed: string[];
      previous: Record<string, string>;
    };
    expect(payload.values.portal_install_label).toBe("Keep this trip on your phone");
    expect(payload.changed).toEqual(["portal_install_label"]);
    expect(payload.previous.portal_install_label).toBe("Old label");
    expect(await rawOf("portal_install_label")).toBe("Keep this trip on your phone");
    expect(await rawOf("site_name")).toBe("Untouched");
  });

  it("reads the default label when the key is unset, without writing it", async () => {
    await db.delete(settings).where(inArray(settings.key, ["portal_install_label"]));
    expect(getSettingsGroupForMobile("portal").values.portal_install_label).toBe(
      "Save this trip to your phone"
    );
    expect(await rawOf("portal_install_label")).toBeNull();
  });

  it("409s on a stale hash and writes nothing", async () => {
    await setRaw({ portal_install_label: "Keep Me" });
    const res = patch("portal", { baseHash: "stale", portal_install_label: "Clobber" });
    expect(res.status).toBe(409);
    expect(await rawOf("portal_install_label")).toBe("Keep Me");
  });

  it("trims and collapses whitespace on save", async () => {
    const before = getSettingsGroupForMobile("portal");
    const res = patch("portal", {
      baseHash: before.hash,
      portal_install_label: "  Save   this trip  ",
    });
    expect(res.status).toBe(200);
    expect(await rawOf("portal_install_label")).toBe("Save this trip");
  });
});

describe("idempotency + clobber safety", () => {
  it("replays the same key + body without rewriting", async () => {
    await setRaw({ site_name: "Before" });
    const before = getSettingsGroupForMobile("identity");
    const key = randomUUID();
    const input = { baseHash: before.hash, site_name: "After" };
    const first = patch("identity", input, key);
    expect(first.status).toBe(200);
    const second = patch("identity", input, key);
    expect(second.replayed).toBe(true);
    expect(second.payload).toEqual(first.payload);
  });

  it("conflicts when the same key carries a different body", async () => {
    const before = getSettingsGroupForMobile("identity");
    const key = randomUUID();
    patch("identity", { baseHash: before.hash, site_name: "One" }, key);
    let caught: unknown = null;
    try {
      patch("identity", { baseHash: before.hash, site_name: "Two" }, key);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MobileApiError);
    expect((caught as MobileApiError).code).toBe("idempotency_conflict");
  });

  it("never touches desktop-only or dead keys", async () => {
    await setRaw({
      admin_email: "myah@example.com",
      font_family: "Inter",
      secondary_color: "#e8b84b",
      welcome_content: '{"photo":"/images/welcome-banner.jpg"}',
    });
    const before = getSettingsGroupForMobile("identity");
    patch("identity", { baseHash: before.hash, tagline: "New tagline" });
    expect(await rawOf("admin_email")).toBe("myah@example.com");
    expect(await rawOf("font_family")).toBe("Inter");
    expect(await rawOf("secondary_color")).toBe("#e8b84b");
    expect(await rawOf("welcome_content")).toBe('{"photo":"/images/welcome-banner.jpg"}');
  });

  it("malformed stored values read soft, never throw", async () => {
    await setRaw({
      primary_color: "red",
      accent_color: "#fff",
      font_pairing: "z",
      site_name: "",
      tagline: "x".repeat(500),
      instagram_url: "not a url",
      logo_path: "general/x.webp",
    });
    expect(getSettingsGroupForMobile("colours").values.palette).toBe("custom");
    expect(getSettingsGroupForMobile("fonts").values.pairing).toBe("a");
    expect(getSettingsGroupForMobile("identity").values.site_name).toBe("");
    expect(getSettingsGroupForMobile("links").values.instagram).toBe("not a url");
    expect(getSettingsGroupForMobile("logo").values.logo_path).toBe("general/x.webp");
  });
});
