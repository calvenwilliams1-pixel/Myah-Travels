import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";

// Mutable cookie jar standing in for next/headers cookies(). The auth
// module reads the session id from here and writes the blank cookie
// back here, exactly like a real request.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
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

import { db } from "@/lib/db";
import { users, sessions } from "@/drizzle/schema";
import {
  lucia,
  createSession,
  destroySession,
  getCurrentUser,
  hashPassword,
} from "./index";

// Runs against the local dev DB, same pattern as password-reset.test.ts:
// unique fixture users per run, cleaned up afterwards.
const runId = Date.now().toString(36);
let userA = 0;
let userB = 0;

async function sessionRow(id: string) {
  const rows = await db.select().from(sessions).where(eq(sessions.id, id));
  return rows[0] ?? null;
}

beforeAll(async () => {
  const [a] = await db
    .insert(users)
    .values({
      username: `logout-a-${runId}`,
      passwordHash: await hashPassword("logout-test-1"),
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userA = a.id;
  const [b] = await db
    .insert(users)
    .values({
      username: `logout-b-${runId}`,
      passwordHash: await hashPassword("logout-test-2"),
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userB = b.id;
});

afterAll(async () => {
  await db.delete(sessions).where(eq(sessions.userId, userA));
  await db.delete(sessions).where(eq(sessions.userId, userB));
  await db.delete(users).where(eq(users.id, userA));
  await db.delete(users).where(eq(users.id, userB));
});

beforeEach(() => {
  jar.clear();
});

describe("destroySession (admin logout)", () => {
  it("creates a session that validates and resolves the current user", async () => {
    const sessionId = await createSession(userA);
    expect(jar.get(lucia.sessionCookieName)).toBe(sessionId);
    expect(await sessionRow(sessionId)).not.toBeNull();

    const { session } = await lucia.validateSession(sessionId);
    expect(session).not.toBeNull();

    const user = await getCurrentUser();
    expect(user?.id).toBe(userA);
  });

  it("revokes the session server-side so a replayed cookie is rejected", async () => {
    const sessionId = await createSession(userA);
    const copiedCookie = jar.get(lucia.sessionCookieName);
    expect(copiedCookie).toBe(sessionId);

    await destroySession();

    // The browser cookie is blanked...
    expect(jar.get(lucia.sessionCookieName)).toBe("");
    // ...and the server-side session row is gone.
    expect(await sessionRow(sessionId)).toBeNull();
    const { session } = await lucia.validateSession(sessionId);
    expect(session).toBeNull();

    // Replay the copied pre-logout cookie: still rejected.
    jar.set(lucia.sessionCookieName, copiedCookie!);
    expect(await getCurrentUser()).toBeNull();
  });

  it("does not throw when there is no session cookie", async () => {
    await expect(destroySession()).resolves.toBeUndefined();
  });

  it("does not throw for an unknown session id", async () => {
    jar.set(lucia.sessionCookieName, "0".repeat(40));
    await expect(destroySession()).resolves.toBeUndefined();
    expect(jar.get(lucia.sessionCookieName)).toBe("");
  });

  it("leaves other users' sessions untouched", async () => {
    const sessionA = await createSession(userA);
    // Direct Lucia create so the jar still holds A's cookie.
    const sessionB = await lucia.createSession(userB.toString(), {});

    await destroySession();

    expect(await sessionRow(sessionA)).toBeNull();
    expect(await sessionRow(sessionB.id)).not.toBeNull();
    const { session } = await lucia.validateSession(sessionB.id);
    expect(session).not.toBeNull();
  });

  it("allows a fresh login after logout", async () => {
    const first = await createSession(userA);
    await destroySession();
    expect(await sessionRow(first)).toBeNull();

    const second = await createSession(userA);
    expect(second).not.toBe(first);
    expect(await sessionRow(second)).not.toBeNull();
    const user = await getCurrentUser();
    expect(user?.id).toBe(userA);
  });
});
