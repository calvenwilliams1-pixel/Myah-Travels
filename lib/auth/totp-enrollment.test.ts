// @vitest-environment node
// TOTP enrolment hardening (bug-hunt pass1-r1 R8, Risky worklist #3):
//  - start must NOT disable an existing 2FA: the candidate secret is
//    parked server-side (lib/auth/totp-enrollment) and the live
//    secret + totpEnabled stay untouched until confirm succeeds.
//    Abandoning setup leaves the old 2FA fully working.
//  - confirm verifies against the pending secret, swaps it in
//    atomically on success, and cancels the pending enrolment after
//    5 wrong codes (mirroring the login pending flow's cap).
//  - re-enrolment (2FA already on) requires the current password,
//    counted toward the shared 5-try / 15-minute lockout; first-time
//    enrolment needs no extra step.
//
// Runs against the clone's real site.db with unique fixture users,
// cleaned up afterwards — same pattern as password-change.test.ts.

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
import { NextRequest } from "next/server";
import { authenticator } from "otplib";

vi.mock("react", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, cache: (fn: unknown) => fn };
});

// Mutable cookie jar standing in for next/headers cookies().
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
import { createSession, hashPassword, verifyTotp } from "@/lib/auth";
import { resetPasswordAttempts } from "@/lib/auth/password-change-attempts";
import {
  getPendingEnrollment,
  resetPendingEnrollment,
} from "@/lib/auth/totp-enrollment";
import { POST as startEnroll } from "@/app/api/auth/enroll-2fa/start/route";
import { POST as confirmEnroll } from "@/app/api/auth/enroll-2fa/confirm/route";

const runId = Date.now().toString(36);
const KNOWN = "enroll-known-password";
const OLD_SECRET = "JBSWY3DPEHPK3PXP";
let userOn = 0; // 2FA already enabled
let userOff = 0; // first-time enrolment
let knownHash = "";

function req(body?: unknown) {
  return new NextRequest("http://localhost/api/auth/enroll-2fa", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function userRow(id: number) {
  const rows = await db.select().from(users).where(eq(users.id, id));
  return rows[0];
}

function wrongCode(secret: string): string {
  const valid = authenticator.generate(secret);
  let candidate = String((parseInt(valid, 10) + 500000) % 1000000).padStart(
    6,
    "0"
  );
  while (verifyTotp(candidate, secret)) {
    candidate = String((parseInt(candidate, 10) + 1) % 1000000).padStart(6, "0");
  }
  return candidate;
}

beforeAll(async () => {
  knownHash = await hashPassword(KNOWN);
  const [on] = await db
    .insert(users)
    .values({
      username: `enroll-on-${runId}`,
      passwordHash: knownHash,
      totpSecret: OLD_SECRET,
      totpEnabled: true,
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userOn = on.id;
  const [off] = await db
    .insert(users)
    .values({
      username: `enroll-off-${runId}`,
      passwordHash: knownHash,
      totpSecret: null,
      totpEnabled: false,
      isActive: true,
      hasCompletedSetup: true,
    })
    .returning();
  userOff = off.id;
});

afterAll(async () => {
  resetPasswordAttempts(userOn);
  resetPasswordAttempts(userOff);
  resetPendingEnrollment(userOn);
  resetPendingEnrollment(userOff);
  await db.delete(sessions).where(eq(sessions.userId, userOn));
  await db.delete(sessions).where(eq(sessions.userId, userOff));
  await db.delete(users).where(eq(users.id, userOn));
  await db.delete(users).where(eq(users.id, userOff));
});

beforeEach(async () => {
  jar.clear();
  resetPasswordAttempts(userOn);
  resetPasswordAttempts(userOff);
  resetPendingEnrollment(userOn);
  resetPendingEnrollment(userOff);
  await db.delete(sessions).where(eq(sessions.userId, userOn));
  await db.delete(sessions).where(eq(sessions.userId, userOff));
  await db
    .update(users)
    .set({ passwordHash: knownHash, totpSecret: OLD_SECRET, totpEnabled: true })
    .where(eq(users.id, userOn));
  await db
    .update(users)
    .set({ passwordHash: knownHash, totpSecret: null, totpEnabled: false })
    .where(eq(users.id, userOff));
});

describe("R8: start does not disable existing 2FA", () => {
  it("re-enrolment start parks the candidate and leaves the live secret + flag untouched", async () => {
    await createSession(userOn);

    const res = await startEnroll(req({ password: KNOWN }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.secret).toBe("string");
    expect(body.secret).not.toBe(OLD_SECRET);
    expect(body.otpauthUrl).toContain(body.secret);

    const row = await userRow(userOn);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(OLD_SECRET);
    expect(getPendingEnrollment(userOn)?.secret).toBe(body.secret);
  });

  it("abandoned enrolment keeps the old code working", async () => {
    await createSession(userOn);
    const res = await startEnroll(req({ password: KNOWN }));
    expect(res.status).toBe(200);
    // No confirm — walk away.

    const row = await userRow(userOn);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(OLD_SECRET);
    expect(
      verifyTotp(authenticator.generate(OLD_SECRET), row.totpSecret as string)
    ).toBe(true);
  });
});

describe("R8: confirm swaps atomically and caps attempts", () => {
  it("a correct code replaces the live secret and clears the pending entry", async () => {
    await createSession(userOn);
    const startRes = await startEnroll(req({ password: KNOWN }));
    const { secret } = await startRes.json();

    const res = await confirmEnroll(
      req({ code: authenticator.generate(secret) })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const row = await userRow(userOn);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(secret);
    expect(getPendingEnrollment(userOn)).toBeNull();

    // Nothing pending any more.
    const again = await confirmEnroll(
      req({ code: authenticator.generate(secret) })
    );
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe("No enrollment in progress");
  });

  it("5 wrong codes cancel the pending enrolment; the old 2FA stays live", async () => {
    await createSession(userOn);
    const startRes = await startEnroll(req({ password: KNOWN }));
    const { secret } = await startRes.json();
    const wrong = wrongCode(secret);

    for (let i = 0; i < 4; i++) {
      const res = await confirmEnroll(req({ code: wrong }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Code did not match");
    }
    const fifth = await confirmEnroll(req({ code: wrong }));
    expect(fifth.status).toBe(400);
    const fifthBody = await fifth.json();
    expect(fifthBody.error).toBe("Too many incorrect codes. Please start again.");
    expect(fifthBody.code).toBe("enrollment_cancelled");

    // Even the correct code is now refused — the pending entry is gone.
    const after = await confirmEnroll(
      req({ code: authenticator.generate(secret) })
    );
    expect(after.status).toBe(400);
    expect((await after.json()).error).toBe("No enrollment in progress");

    const row = await userRow(userOn);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(OLD_SECRET);
  });

  it("confirm with nothing pending is refused", async () => {
    await createSession(userOn);
    const res = await confirmEnroll(req({ code: "123456" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("No enrollment in progress");
  });
});

describe("R8: re-enrolment requires the current password", () => {
  it("no password → refused, nothing parked, live 2FA untouched", async () => {
    await createSession(userOn);

    const res = await startEnroll(req());
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("password_required");

    expect(getPendingEnrollment(userOn)).toBeNull();
    const row = await userRow(userOn);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(OLD_SECRET);
  });

  it("wrong password → refused, nothing parked", async () => {
    await createSession(userOn);

    const res = await startEnroll(req({ password: "wrong-password" }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.code).toBe("password_incorrect");
    expect(body.error).toMatch(/attempts remaining/);

    expect(getPendingEnrollment(userOn)).toBeNull();
    const row = await userRow(userOn);
    expect(row.totpSecret).toBe(OLD_SECRET);
  });

  it("5 wrong passwords trip the shared lockout; the right password is then refused too", async () => {
    await createSession(userOn);

    let lastStatus = 0;
    let lastBody: { code?: string } = {};
    for (let i = 0; i < 5; i++) {
      const res = await startEnroll(req({ password: "wrong-password" }));
      lastStatus = res.status;
      lastBody = await res.json();
    }
    expect(lastStatus).toBe(429);
    expect(lastBody.code).toBe("password_locked");

    const res = await startEnroll(req({ password: KNOWN }));
    expect(res.status).toBe(429);
    expect(getPendingEnrollment(userOn)).toBeNull();
  });
});

describe("R8: first-time enrolment is unchanged", () => {
  it("no password needed; start parks, confirm enables", async () => {
    await createSession(userOff);

    const startRes = await startEnroll(req());
    expect(startRes.status).toBe(200);
    const { secret, otpauthUrl } = await startRes.json();
    expect(otpauthUrl).toContain(secret);

    // Not enabled until the code confirms.
    let row = await userRow(userOff);
    expect(row.totpEnabled).toBe(false);
    expect(row.totpSecret).toBeNull();

    const res = await confirmEnroll(
      req({ code: authenticator.generate(secret) })
    );
    expect(res.status).toBe(200);

    row = await userRow(userOff);
    expect(row.totpEnabled).toBe(true);
    expect(row.totpSecret).toBe(secret);
  });
});
