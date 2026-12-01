// @vitest-environment node
// Wiring audit B2 (2026-11-30): signed-in portal clients got 403 on
// public blog photos — the uploads route's public-content tier only
// ran when no portal session cookie was present. The public check now
// runs for every non-admin; portal-private files stay gated behind
// membership of the owning portal. Real DB + real files, tagged
// fixtures, cleaned up children-first (no FK cascades).

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  portalItems,
  portalMembers,
  portalSessions,
  portals,
  posts,
} from "@/drizzle/schema";
import { createPortal, hashToken } from "@/lib/portal";
import { GET } from "@/app/api/uploads/[...path]/route";

const { cookieJar } = vi.hoisted(() => ({
  cookieJar: [] as { name: string; value: string }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieJar,
    get: (name: string) => cookieJar.find((c) => c.name === name),
  }),
}));

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const TAG = uniq();

const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");
const PUBLIC_REL = `itinerary-photos/auditfix-public-${TAG}.webp`;
const PRIVATE_REL = `itinerary-photos/auditfix-private-${TAG}.webp`;
const OWN_REL = `itinerary-photos/auditfix-own-${TAG}.webp`;
const UNREF_REL = `itinerary-photos/auditfix-unref-${TAG}.webp`;
const ALL_RELS = [PUBLIC_REL, PRIVATE_REL, OWN_REL, UNREF_REL];

let portalAId = 0; // the member's portal
let portalBId = 0; // someone else's portal
let memberId = 0;
let postId = 0;
let memberCookie: { name: string; value: string };

async function getFile(
  rel: string,
  cookies: { name: string; value: string }[]
): Promise<number> {
  cookieJar.length = 0;
  cookieJar.push(...cookies);
  const req = new NextRequest(`http://localhost/api/uploads/${rel}`);
  const res = await GET(req, { params: { path: rel.split("/") } });
  await res.arrayBuffer();
  return res.status;
}

beforeAll(async () => {
  // Files on disk (bytes don't matter; the route serves by extension).
  fs.mkdirSync(path.join(UPLOADS_DIR, "itinerary-photos"), { recursive: true });
  for (const rel of ALL_RELS) {
    fs.writeFileSync(path.join(UPLOADS_DIR, rel), Buffer.from("auditfix-fixture"));
  }

  const [portalA] = await createPortal({ name: `Auditfix A ${TAG}` });
  const [portalB] = await createPortal({ name: `Auditfix B ${TAG}` });
  portalAId = portalA.id;
  portalBId = portalB.id;

  const email = `auditfix-member-${TAG}@example.com`;
  await db.insert(portalMembers).values({
    portalId: portalAId,
    email,
    name: "Auditfix Member",
    status: "active",
  });
  const [member] = await db
    .select({ id: portalMembers.id })
    .from(portalMembers)
    .where(eq(portalMembers.email, email))
    .limit(1);
  memberId = member.id;

  const raw = randomBytes(32).toString("base64url");
  await db.insert(portalSessions).values({
    id: hashToken(raw),
    portalId: portalAId,
    memberId,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  memberCookie = { name: `portal_session_${portalAId}`, value: raw };

  // Published post referencing the public file (block JSON needle).
  const slug = `auditfix-post-${TAG}`;
  await db.insert(posts).values({
    title: `Auditfix post ${TAG}`,
    slug,
    content: JSON.stringify({
      blocks: [
        {
          id: "g",
          type: "gallery",
          data: { images: [{ url: `/api/uploads/${PUBLIC_REL}`, caption: "" }] },
        },
      ],
    }),
    status: "published",
  });
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.slug, slug))
    .limit(1);
  postId = post.id;

  // Private file attached to portal B only; own file attached to A.
  await db.insert(portalItems).values({
    portalId: portalBId,
    sourceType: "portal_specific",
    title: `Auditfix private ${TAG}`,
    type: "image",
    category: "document",
    filePath: PRIVATE_REL,
    isVisible: true,
  });
  await db.insert(portalItems).values({
    portalId: portalAId,
    sourceType: "portal_specific",
    title: `Auditfix own ${TAG}`,
    type: "image",
    category: "document",
    filePath: OWN_REL,
    isVisible: true,
  });
});

afterAll(async () => {
  await db.delete(portalSessions).where(eq(portalSessions.memberId, memberId));
  await db.delete(portalItems).where(eq(portalItems.portalId, portalAId));
  await db.delete(portalItems).where(eq(portalItems.portalId, portalBId));
  await db.delete(portalMembers).where(eq(portalMembers.id, memberId));
  await db.delete(posts).where(eq(posts.id, postId));
  await db.delete(portals).where(eq(portals.id, portalAId));
  await db.delete(portals).where(eq(portals.id, portalBId));
  for (const rel of ALL_RELS) {
    fs.rmSync(path.join(UPLOADS_DIR, rel), { force: true });
  }
});

describe("uploads route public tier with portal session (audit B2)", () => {
  it("anonymous GET of a published-post photo is 200 (unchanged)", async () => {
    expect(await getFile(PUBLIC_REL, [])).toBe(200);
  });

  it("portal member GET of a published-post photo is 200 (B2 fix)", async () => {
    expect(await getFile(PUBLIC_REL, [memberCookie])).toBe(200);
  });

  it("portal member GET of another portal's private file is 403 (tier intact)", async () => {
    expect(await getFile(PRIVATE_REL, [memberCookie])).toBe(403);
  });

  it("portal member GET of their own portal's file is 200", async () => {
    expect(await getFile(OWN_REL, [memberCookie])).toBe(200);
  });

  it("anonymous GET of a portal-private file is 401", async () => {
    expect(await getFile(PRIVATE_REL, [])).toBe(401);
  });

  it("anonymous GET of an unreferenced file is 401 (unchanged)", async () => {
    expect(await getFile(UNREF_REL, [])).toBe(401);
  });

  it("portal member GET of an unreferenced file is 403 (unchanged)", async () => {
    expect(await getFile(UNREF_REL, [memberCookie])).toBe(403);
  });
});
