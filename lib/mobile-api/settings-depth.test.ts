// @vitest-environment node
// Settings depth for /m (parity fix slice G, 2026-12-01): wording
// save/reset, tag actions, certifications, email retry, stale
// prune, password change, admin-email group. Runs against the
// clone's real site.db; every fixture is created and removed
// here, wording overrides and the admin_email row are restored
// exactly, and the dev user's password hash is restored.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { and, eq, inArray, lt, lte } from "drizzle-orm";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

import { db } from "@/lib/db";
import {
  certifications,
  emailQueue,
  entities,
  settings,
  tags,
  users,
} from "@/drizzle/schema";
import { MobileApiError } from "./index";
import {
  changePasswordForMobile,
  getEmailQueueForMobile,
  listCertificationsForMobile,
  listStaleEntitiesForMobile,
  listTagsForMobile,
  listWordingForMobile,
  parseCertAction,
  parsePasswordChange,
  parseStalePrune,
  parseTagAction,
  parseWordingPatch,
  pruneStaleForMobile,
  resetPasswordAttempts,
  retryEmailQueueForMobile,
  runCertActionForMobile,
  runTagActionForMobile,
  saveWordingForMobile,
} from "./settings-depth";
import { hashPassword } from "@/lib/auth";
import { WORDING_BY_KEY } from "@/lib/wording/registry";
import {
  getSettingsGroupForMobile,
  parseSettingsPatch,
  patchSettingsComposite,
} from "./settings";
import { withIdempotency } from "./index";
import { randomUUID } from "crypto";

const stamp = `g-test-${Date.now()}`;
const DEV_USER_ID = 2;

let savedSettings: { key: string; value: string | null; updatedAt: string | null }[] = [];
let savedPasswordHash: string | null = null;
const createdTagIds: number[] = [];
const createdCertIds: number[] = [];
const createdEntityIds: number[] = [];
const createdEmailIds: number[] = [];

const TEST_SETTING_KEYS = ["wording_invite_subject", "admin_email"];

beforeAll(async () => {
  savedSettings = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, TEST_SETTING_KEYS));
  const dev = await db.select().from(users).where(eq(users.id, DEV_USER_ID)).limit(1);
  savedPasswordHash = dev[0]?.passwordHash ?? null;
});

afterAll(async () => {
  await db.delete(settings).where(inArray(settings.key, TEST_SETTING_KEYS));
  for (const row of savedSettings) {
    await db.insert(settings).values(row);
  }
  if (savedPasswordHash) {
    await db
      .update(users)
      .set({ passwordHash: savedPasswordHash })
      .where(eq(users.id, DEV_USER_ID));
  }
  resetPasswordAttempts(DEV_USER_ID);
  if (createdTagIds.length) {
    await db.delete(tags).where(inArray(tags.id, createdTagIds));
  }
  if (createdCertIds.length) {
    await db.delete(certifications).where(inArray(certifications.id, createdCertIds));
  }
  if (createdEntityIds.length) {
    await db.delete(entities).where(inArray(entities.id, createdEntityIds));
  }
  if (createdEmailIds.length) {
    await db.delete(emailQueue).where(inArray(emailQueue.id, createdEmailIds));
  }
});

describe("wording", () => {
  it("lists every registry entry grouped", async () => {
    const list = await listWordingForMobile();
    expect(list.entries.length).toBe(Object.keys(WORDING_BY_KEY).length);
    expect(list.groups.map((g) => g.id)).toEqual([
      "invite",
      "access",
      "portal-messages",
      "about",
    ]);
  });

  it("saves an override, then resets to standard with an empty save", async () => {
    const saved = await saveWordingForMobile(
      { key: "invite_subject", value: "Your {portal} trip link" },
      DEV_USER_ID
    );
    expect(saved.status).toBe(200);
    const rows = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "wording_invite_subject"));
    expect(rows[0]?.value).toBe("Your {portal} trip link");

    const reset = await saveWordingForMobile({ key: "invite_subject", value: "" }, DEV_USER_ID);
    expect(reset.status).toBe(200);
    const after = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "wording_invite_subject"));
    expect(after.length).toBe(0);
  });

  it("rejects a value with a token the field cannot use", async () => {
    await expect(
      saveWordingForMobile({ key: "invite_subject", value: "Hi {bogus}" }, DEV_USER_ID)
    ).rejects.toBeInstanceOf(MobileApiError);
  });

  it("rejects an unknown key and a malformed body", async () => {
    await expect(
      saveWordingForMobile({ key: "nope", value: "x" }, DEV_USER_ID)
    ).rejects.toBeInstanceOf(MobileApiError);
    expect(() => parseWordingPatch({ key: "invite_subject" })).toThrow();
    expect(() => parseWordingPatch({ key: "invite_subject", value: "x", extra: 1 })).toThrow();
  });
});

describe("tags", () => {
  it("renames, aliases, merges, and deletes through the shared libs", async () => {
    const a = await db
      .insert(tags)
      .values({ name: `${stamp}-a`, slug: `${stamp}-a` })
      .returning();
    const b = await db
      .insert(tags)
      .values({ name: `${stamp}-b`, slug: `${stamp}-b` })
      .returning();
    const c = await db
      .insert(tags)
      .values({ name: `${stamp}-c`, slug: `${stamp}-c` })
      .returning();
    createdTagIds.push(a[0].id, b[0].id, c[0].id);

    const renamed = await runTagActionForMobile({
      action: "rename",
      tagId: a[0].id,
      newName: `${stamp}-renamed`,
    });
    expect(renamed.status).toBe(200);
    const renamedRow = await db.select().from(tags).where(eq(tags.id, a[0].id));
    expect(renamedRow[0].name).toBe(`${stamp}-renamed`);

    await runTagActionForMobile({
      action: "addAlias",
      aliasId: b[0].id,
      canonicalId: a[0].id,
    });
    let list = await listTagsForMobile();
    const canon = list.tags.find((t) => t.id === a[0].id);
    expect(canon?.aliasesOf.map((x) => x.id)).toContain(b[0].id);

    await runTagActionForMobile({ action: "removeAlias", aliasId: b[0].id });
    list = await listTagsForMobile();
    expect(list.tags.find((t) => t.id === a[0].id)?.aliasesOf.length).toBe(0);

    await runTagActionForMobile({
      action: "merge",
      sourceId: c[0].id,
      targetId: a[0].id,
    });
    const gone = await db.select().from(tags).where(eq(tags.id, c[0].id));
    expect(gone.length).toBe(0);
    createdTagIds.splice(createdTagIds.indexOf(c[0].id), 1);

    await runTagActionForMobile({ action: "delete", tagId: b[0].id });
    const deleted = await db.select().from(tags).where(eq(tags.id, b[0].id));
    expect(deleted.length).toBe(0);
    createdTagIds.splice(createdTagIds.indexOf(b[0].id), 1);
  });

  it("rejects incomplete actions", () => {
    expect(() => parseTagAction({ action: "merge", sourceId: 1 })).toThrow();
    expect(() => parseTagAction({ action: "rename", tagId: 1 })).toThrow();
  });
});

describe("certifications", () => {
  it("adds and soft-deletes, listing visible rows only", async () => {
    const added = await runCertActionForMobile(
      { action: "add", title: `${stamp}-cert`, organization: "Org", yearEarned: "2026" },
      DEV_USER_ID
    );
    expect(added.status).toBe(200);
    const rows = await db
      .select()
      .from(certifications)
      .where(eq(certifications.title, `${stamp}-cert`));
    expect(rows.length).toBe(1);
    createdCertIds.push(rows[0].id);

    const list = await listCertificationsForMobile();
    expect(list.certifications.map((c) => c.id)).toContain(rows[0].id);

    await runCertActionForMobile({ action: "delete", id: rows[0].id }, DEV_USER_ID);
    const after = await listCertificationsForMobile();
    expect(after.certifications.map((c) => c.id)).not.toContain(rows[0].id);
    const rowAfter = await db
      .select()
      .from(certifications)
      .where(eq(certifications.id, rows[0].id));
    expect(rowAfter[0].deletedAt).not.toBeNull();
  });

  it("rejects a bad year", () => {
    expect(() =>
      parseCertAction({ action: "add", title: "x", yearEarned: "26" })
    ).toThrow();
  });
});

describe("email queue", () => {
  it("retries failed mail back to pending", async () => {
    const inserted = await db
      .insert(emailQueue)
      .values({
        toEmail: `${stamp}@example.invalid`,
        subject: `${stamp} subject`,
        body: "body",
        status: "failed",
        attempts: 3,
        errorMessage: "boom",
      })
      .returning({ id: emailQueue.id });
    createdEmailIds.push(inserted[0].id);

    const before = await getEmailQueueForMobile();
    expect(before.failed.map((f) => f.id)).toContain(inserted[0].id);

    const retried = await retryEmailQueueForMobile();
    expect(retried.status).toBe(200);
    const row = await db.select().from(emailQueue).where(eq(emailQueue.id, inserted[0].id));
    expect(row[0].status).toBe("pending");
    expect(row[0].errorMessage).toBeNull();
  });
});

describe("stale entities", () => {
  it("lists only once-used 90+ day entities and prunes one", async () => {
    const old = new Date();
    old.setDate(old.getDate() - 120);
    const staleRow = await db
      .insert(entities)
      .values({
        kind: "stay",
        canonicalName: `${stamp}-stale`,
        identity: "{}",
        useCount: 1,
        lastUsedAt: old.toISOString(),
      })
      .returning({ id: entities.id });
    const freshRow = await db
      .insert(entities)
      .values({
        kind: "stay",
        canonicalName: `${stamp}-fresh`,
        identity: "{}",
        useCount: 1,
        lastUsedAt: new Date().toISOString(),
      })
      .returning({ id: entities.id });
    createdEntityIds.push(staleRow[0].id, freshRow[0].id);

    const list = await listStaleEntitiesForMobile();
    const ids = list.entities.map((e) => e.id);
    expect(ids).toContain(staleRow[0].id);
    expect(ids).not.toContain(freshRow[0].id);

    const pruned = await pruneStaleForMobile({ id: staleRow[0].id });
    expect(pruned.status).toBe(200);
    const gone = await db.select().from(entities).where(eq(entities.id, staleRow[0].id));
    expect(gone.length).toBe(0);
    createdEntityIds.splice(createdEntityIds.indexOf(staleRow[0].id), 1);
  });

  // pass1-booking R7 (Risky #23): single-id prune must re-check
  // staleness at delete time — a fresh entity, or one used again
  // after the list loaded, is kept with removed: 0.
  type PrunePayload = { ok: boolean; removed: number; entities: { id: number }[] };

  async function insertEntity(name: string, useCount: number, lastUsedAt: string) {
    const row = await db
      .insert(entities)
      .values({ kind: "stay", canonicalName: name, identity: "{}", useCount, lastUsedAt })
      .returning({ id: entities.id });
    createdEntityIds.push(row[0].id);
    return row[0].id;
  }
  async function entityExists(id: number) {
    const rows = await db.select().from(entities).where(eq(entities.id, id));
    return rows.length === 1;
  }

  it("keeps a fresh entity on single-id prune (removed: 0)", async () => {
    const id = await insertEntity(`${stamp}-fresh5`, 5, new Date().toISOString());
    const res = await pruneStaleForMobile({ id });
    expect(res.status).toBe(200);
    expect((res.payload as PrunePayload).removed).toBe(0);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps a once-used but recently touched entity (removed: 0)", async () => {
    const id = await insertEntity(`${stamp}-recent1`, 1, new Date().toISOString());
    const res = await pruneStaleForMobile({ id });
    expect((res.payload as PrunePayload).removed).toBe(0);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps a twice-used old entity (removed: 0)", async () => {
    const old = new Date();
    old.setDate(old.getDate() - 120);
    const id = await insertEntity(`${stamp}-old2`, 2, old.toISOString());
    const res = await pruneStaleForMobile({ id });
    expect((res.payload as PrunePayload).removed).toBe(0);
    expect(await entityExists(id)).toBe(true);
  });

  it("keeps an entity that became fresh after the list loaded", async () => {
    const old = new Date();
    old.setDate(old.getDate() - 120);
    const id = await insertEntity(`${stamp}-raced`, 1, old.toISOString());
    const list = await listStaleEntitiesForMobile();
    expect(list.entities.map((e) => e.id)).toContain(id);
    // Used again after the screen loaded (upsert bumps count + date).
    await db
      .update(entities)
      .set({ useCount: 2, lastUsedAt: new Date().toISOString() })
      .where(eq(entities.id, id));
    const res = await pruneStaleForMobile({ id });
    expect(res.status).toBe(200);
    expect((res.payload as PrunePayload).removed).toBe(0);
    expect(await entityExists(id)).toBe(true);
  });

  it("single-id prune of a missing id removes nothing", async () => {
    const res = await pruneStaleForMobile({ id: 999999999 });
    expect(res.status).toBe(200);
    expect((res.payload as PrunePayload).removed).toBe(0);
  });

  it("all:true removes only rows still stale, keeps fresh ones", async () => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);
    // Snapshot any pre-existing stale rows so the test can put
    // back anything all:true removed that is not a fixture here.
    const preStale = await db
      .select()
      .from(entities)
      .where(and(lte(entities.useCount, 1), lt(entities.lastUsedAt, cutoff.toISOString())));
    const old = new Date();
    old.setDate(old.getDate() - 120);
    const staleId = await insertEntity(`${stamp}-all-stale`, 1, old.toISOString());
    const freshId = await insertEntity(`${stamp}-all-fresh`, 3, new Date().toISOString());
    try {
      const res = await pruneStaleForMobile({ all: true });
      expect(res.status).toBe(200);
      expect((res.payload as PrunePayload).removed).toBeGreaterThanOrEqual(1);
      expect(await entityExists(staleId)).toBe(false);
      expect(await entityExists(freshId)).toBe(true);
      createdEntityIds.splice(createdEntityIds.indexOf(staleId), 1);
    } finally {
      for (const row of preStale) {
        if (!(await entityExists(row.id))) {
          await db.insert(entities).values(row);
        }
      }
    }
  });

  it("rejects an empty prune body", () => {
    expect(() => parseStalePrune({})).toThrow();
  });
});

describe("password change", () => {
  it("rejects a wrong current password and a short new one", async () => {
    resetPasswordAttempts(DEV_USER_ID);
    const known = await hashPassword("slice-g-known-password");
    await db.update(users).set({ passwordHash: known }).where(eq(users.id, DEV_USER_ID));

    await expect(
      changePasswordForMobile(
        {
          currentPassword: "wrong-password",
          newPassword: "long-enough-password",
          confirmPassword: "long-enough-password",
        },
        DEV_USER_ID
      )
    ).rejects.toBeInstanceOf(MobileApiError);

    await expect(
      changePasswordForMobile(
        {
          currentPassword: "slice-g-known-password",
          newPassword: "short",
          confirmPassword: "short",
        },
        DEV_USER_ID
      )
    ).rejects.toBeInstanceOf(MobileApiError);
  });

  it("changes the password with the right current password", async () => {
    resetPasswordAttempts(DEV_USER_ID);
    const result = await changePasswordForMobile(
      {
        currentPassword: "slice-g-known-password",
        newPassword: "slice-g-new-password",
        confirmPassword: "slice-g-new-password",
      },
      DEV_USER_ID
    );
    expect(result.status).toBe(200);
    // Same password again is refused.
    await expect(
      changePasswordForMobile(
        {
          currentPassword: "slice-g-new-password",
          newPassword: "slice-g-new-password",
          confirmPassword: "slice-g-new-password",
        },
        DEV_USER_ID
      )
    ).rejects.toBeInstanceOf(MobileApiError);
  });

  it("rejects a malformed body", () => {
    expect(() => parsePasswordChange({ currentPassword: "x" })).toThrow();
  });
});

describe("admin email (contact group)", () => {
  it("saves a valid address and rejects a bad one", () => {
    const before = getSettingsGroupForMobile("contact");
    const ok = withIdempotency({
      key: randomUUID(),
      endpoint: "PATCH /api/m/settings/contact",
      userId: DEV_USER_ID,
      body: { baseHash: before.hash, admin_email: "notices@example.com" },
      execute: (tx) =>
        patchSettingsComposite(
          tx,
          "contact",
          parseSettingsPatch("contact", {
            baseHash: before.hash,
            admin_email: "notices@example.com",
          }),
          DEV_USER_ID
        ),
    });
    expect(ok.status).toBe(200);
    expect(getSettingsGroupForMobile("contact").values.admin_email).toBe(
      "notices@example.com"
    );

    const now = getSettingsGroupForMobile("contact");
    expect(() =>
      withIdempotency({
        key: randomUUID(),
        endpoint: "PATCH /api/m/settings/contact",
        userId: DEV_USER_ID,
        body: { baseHash: now.hash, admin_email: "not-an-email" },
        execute: (tx) =>
          patchSettingsComposite(
            tx,
            "contact",
            parseSettingsPatch("contact", {
              baseHash: now.hash,
              admin_email: "not-an-email",
            }),
            DEV_USER_ID
          ),
      })
    ).toThrow();
  });
});
