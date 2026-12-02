// @vitest-environment node
// Password change hardening (bug-hunt pass1-r1 R6 + R9, Risky
// worklist #2):
//  R6: a successful password change (desktop or /m) ends every
//      other session for the user; the session making the request
//      stays signed in. (Forgot-password reset already did this.)
//  R9: the 5-try / 15-minute lockout lives in ONE server-side store
//      shared by desktop and /m. Desktop used to keep it in a
//      deletable client cookie; /m kept a separate Map.
//
// Runs against the clone's real site.db with unique fixture users,
// cleaned up afterwards — same pattern as logout.test.ts.

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

// Mutable cookie jar standing in for next/headers cookies(). Plain
// (non-async) function so both sync and awaiting callers work.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () =>
      [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

import { db } from "@/lib/db";
import { users, sessions } from "@/drizzle/schema";
import { lucia, createSession, hashPassword, verifyPassword } from "@/lib/auth";
import {
  clearPasswordChangeAttempts,
  getPasswordChangeLockout,
  recordFailedPasswordChangeAttempt,
  resetPasswordAttempts,
} from "@/lib/auth/password-change-attempts";
import { changePasswordForMobile } from "@/lib/mobile-api/settings-depth";
import { changePasswordAction } from "@/app/admin/(dashboard)/settings/password/actions";

const runId = Date.now().toString(36);
const KNOWN = "pwchange-known-password";
let userA = 0;
let userB = 0;
let knownHash = "";

async function sessionRow(id: string) {
  const rows = await db.select().from(sessions).where(eq(sessions.id, id));
  return rows[0] ?? null;
}

function desktopForm(current: string, next = "pwchange-new-password") {
  const fd = new FormData();
  fd.set("current_password", current);
  fd.set("new_password", next);
  fd.set("confirm_password", next);
  return fd;
}

function mobileInput(current: string, next = "pwchange-new-password") {
  return {
    currentPassword: current,
    newPassword: next,
    confirmPassword: next,
  };
}

beforeAll(async () => {
  knownHash = await hashPassword(KNOWN);
  const [a] = await db
    .insert(users)
    .values({
      username: `pwchange-a-${runId}`,
      passwordHash: knownHash,
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userA = a.id;
  const [b] = await db
    .insert(users)
    .values({
      username: `pwchange-b-${runId}`,
      passwordHash: await hashPassword("pwchange-b-password"),
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userB = b.id;
});

afterAll(async () => {
  resetPasswordAttempts(userA);
  resetPasswordAttempts(userB);
  await db.delete(sessions).where(eq(sessions.userId, userA));
  await db.delete(sessions).where(eq(sessions.userId, userB));
  await db.delete(users).where(eq(users.id, userA));
  await db.delete(users).where(eq(users.id, userB));
});

beforeEach(async () => {
  jar.clear();
  resetPasswordAttempts(userA);
  resetPasswordAttempts(userB);
  await db.delete(sessions).where(eq(sessions.userId, userA));
  await db.delete(sessions).where(eq(sessions.userId, userB));
  await db
    .update(users)
    .set({ passwordHash: knownHash })
    .where(eq(users.id, userA));
});

describe("shared attempt store", () => {
  it("counts failures, locks on the fifth, and clears on demand", () => {
    expect(getPasswordChangeLockout(userA).locked).toBe(false);
    for (let i = 0; i < 4; i++) {
      const r = recordFailedPasswordChangeAttempt(userA);
      expect(r.lockedNow).toBe(false);
      expect(r.attemptsRemaining).toBe(4 - i);
    }
    const fifth = recordFailedPasswordChangeAttempt(userA);
    expect(fifth.lockedNow).toBe(true);

    const lockout = getPasswordChangeLockout(userA);
    expect(lockout.locked).toBe(true);
    expect(lockout.remainingMinutes).toBe(15);

    clearPasswordChangeAttempts(userA);
    expect(getPasswordChangeLockout(userA).locked).toBe(false);
  });
});

describe("R6: password change ends other sessions", () => {
  it("mobile change (explicit current session) keeps current, kills others, spares other users", async () => {
    const current = await lucia.createSession(userA.toString(), {});
    const other = await lucia.createSession(userA.toString(), {});
    const otherUser = await lucia.createSession(userB.toString(), {});

    const result = await changePasswordForMobile(
      mobileInput(KNOWN),
      userA,
      current.id
    );
    expect(result.status).toBe(200);

    expect(await sessionRow(current.id)).not.toBeNull();
    expect(await sessionRow(other.id)).toBeNull();
    expect(await sessionRow(otherUser.id)).not.toBeNull();

    const { session } = await lucia.validateSession(current.id);
    expect(session).not.toBeNull();
  });

  it("mobile change (cookie fallback) keeps the cookie's session", async () => {
    const current = await lucia.createSession(userA.toString(), {});
    const other = await lucia.createSession(userA.toString(), {});
    jar.set(lucia.sessionCookieName, current.id);

    const result = await changePasswordForMobile(mobileInput(KNOWN), userA);
    expect(result.status).toBe(200);

    expect(await sessionRow(current.id)).not.toBeNull();
    expect(await sessionRow(other.id)).toBeNull();
  });

  it("desktop change keeps the current session and kills others", async () => {
    const currentId = await createSession(userA); // jar holds the cookie
    const other = await lucia.createSession(userA.toString(), {});

    const result = await changePasswordAction(desktopForm(KNOWN));
    expect(result).toEqual({ success: true });

    expect(await sessionRow(currentId)).not.toBeNull();
    expect(await sessionRow(other.id)).toBeNull();
    expect(jar.get(lucia.sessionCookieName)).toBe(currentId);
  });

  it("the new password actually works after a desktop change", async () => {
    await createSession(userA);
    const result = await changePasswordAction(desktopForm(KNOWN));
    expect(result).toEqual({ success: true });

    const rows = await db.select().from(users).where(eq(users.id, userA));
    expect(await verifyPassword("pwchange-new-password", rows[0].passwordHash)).toBe(true);
    expect(await verifyPassword(KNOWN, rows[0].passwordHash)).toBe(false);
  });
});

describe("R9: server-side lockout, shared across surfaces", () => {
  it("desktop lockout survives deleting (and planting) the old cookie", async () => {
    await createSession(userA);

    let last: { error?: string } | undefined;
    for (let i = 0; i < 5; i++) {
      last = await changePasswordAction(desktopForm("wrong-password"));
    }
    expect(last?.error).toBe("Too many failed attempts. Locked for 15 minutes.");

    // The action never sets the old attempts cookie...
    expect(jar.has("pw_change_attempts")).toBe(false);
    // ...and planting then deleting one changes nothing.
    jar.set("pw_change_attempts", JSON.stringify({ count: 0 }));
    jar.delete("pw_change_attempts");

    const after = await changePasswordAction(desktopForm("wrong-password"));
    expect(after.error).toBe("Too many attempts. Try again in 15 minutes.");
  });

  it("failures on desktop and /m add up in one store", async () => {
    await createSession(userA);

    // 3 wrong tries on desktop.
    for (let i = 0; i < 3; i++) {
      const r = await changePasswordAction(desktopForm("wrong-password"));
      expect(r.error).toMatch(/Current password is incorrect/);
    }
    // 4th wrong try on /m: one remaining.
    await expect(
      changePasswordForMobile(mobileInput("wrong-password"), userA)
    ).rejects.toThrow("Current password is incorrect. 1 attempts remaining.");
    // 5th wrong try on /m trips the lock.
    await expect(
      changePasswordForMobile(mobileInput("wrong-password"), userA)
    ).rejects.toThrow("Too many failed attempts. Locked for 15 minutes.");

    // Both surfaces now refuse, even with the right password.
    const desktop = await changePasswordAction(desktopForm(KNOWN));
    expect(desktop.error).toBe("Too many attempts. Try again in 15 minutes.");
    await expect(
      changePasswordForMobile(mobileInput(KNOWN), userA)
    ).rejects.toThrow("Too many attempts. Try again in 15 minutes.");
  });

  it("a successful change clears the counter on both surfaces", async () => {
    await createSession(userA);

    // 4 wrong tries, then a successful change.
    for (let i = 0; i < 4; i++) {
      await changePasswordAction(desktopForm("wrong-password"));
    }
    const ok = await changePasswordAction(desktopForm(KNOWN));
    expect(ok).toEqual({ success: true });

    // Counter restarted: 4 more wrong tries do not lock.
    let last: { error?: string } | undefined;
    for (let i = 0; i < 4; i++) {
      last = await changePasswordAction(desktopForm("wrong-password"));
    }
    expect(last?.error).toBe("Current password is incorrect. 1 attempts remaining.");
    expect(getPasswordChangeLockout(userA).locked).toBe(false);
  });

  it("desktop messages are unchanged for a single wrong try", async () => {
    await createSession(userA);
    const r = await changePasswordAction(desktopForm("wrong-password"));
    expect(r.error).toBe("Current password is incorrect. 4 attempts remaining.");
  });
});
