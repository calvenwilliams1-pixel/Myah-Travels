import { db } from "@/lib/db";
import {
  portals,
  portalMembers,
  portalMagicLinks,
  portalSessions,
  portalNotices,
  portalDocuments,
  portalFaqs,
} from "@/drizzle/schema";
import { eq, and, or, isNull, isNotNull, desc, ne } from "drizzle-orm";
import crypto from "crypto";
import { queueEmail, queueBulkEmails, isEmailSuppressed } from "@/lib/email";
import { magicLinkEmail, portalNoticeEmail, globalAnnouncementEmail } from "@/lib/email/templates";
import { unsubscribeUrlFor } from "@/lib/email/unsubscribe";
import { getInviteCopy, loadEmailIdentity, formatExpiryLabel } from "@/lib/wording";
// (Settings are read straight from the table here — lib/settings
// uses React's cache(), which only exists in the server runtime.)
import { logActivity } from "@/lib/logging";
import { upsertPersonByEmail, recordTrip } from "@/lib/clients/people";

// ============================================
// PORTAL CRUD
// ============================================

export async function getPortals(options?: { includeArchived?: boolean }) {
  const conditions = [isNull(portals.deletedAt)];
  if (!options?.includeArchived) {
    conditions.push(eq(portals.isActive, true));
  }
  return db.select().from(portals).where(and(...conditions)).orderBy(desc(portals.createdAt));
}

export async function getPortalById(id: number) {
  const result = await db.select().from(portals).where(eq(portals.id, id)).limit(1);
  return result[0] ?? null;
}

export async function getPortalBySlug(slug: string) {
  const result = await db.select().from(portals)
    .where(and(eq(portals.slug, slug), isNull(portals.deletedAt)))
    .limit(1);
  return result[0] ?? null;
}

export async function getDeletedPortals() {
  return db.select().from(portals)
    .where(isNotNull(portals.deletedAt))
    .orderBy(desc(portals.deletedAt));
}

export async function restorePortal(id: number) {
  return db.update(portals)
    .set({ deletedAt: null, isActive: true, archivedAt: null })
    .where(eq(portals.id, id));
}

/** Bring an archived portal back (isActive=true). Session rows were
 * kept at archive time, so members' existing cookies work again. */
export async function unarchivePortal(id: number) {
  return db.update(portals)
    .set({ isActive: true, archivedAt: null })
    .where(eq(portals.id, id));
}

async function generateUniqueSlug(baseSlug: string): Promise<string> {
  let slug = baseSlug;
  let counter = 1;

  while (true) {
    const existing = await db.select().from(portals).where(eq(portals.slug, slug)).limit(1);
    if (existing.length === 0) return slug;
    counter += 1;
    slug = `${baseSlug}-${counter}`;
  }
}

export async function createPortal(data: {
  name: string;
  departureDate?: string;
  returnDate?: string;
  heroTitle?: string;
  heroSubtitle?: string;
  heroImage?: string;
  heroPreset?: string;
  isPromo?: boolean;
}) {
  const baseSlug = data.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

  const slug = await generateUniqueSlug(baseSlug);

  return db.insert(portals).values({
    name: data.name,
    slug,
    departureDate: data.departureDate ?? null,
    returnDate: data.returnDate ?? null,
    heroTitle: data.heroTitle ?? null,
    heroSubtitle: data.heroSubtitle ?? null,
    heroImage: data.heroImage ?? null,
    heroPreset: data.heroPreset ?? "brand",
    isActive: true,
    isPromo: data.isPromo ?? false,
  }).returning();
}

/** The one promo portal, if it has been created. */
export async function getPromoPortal() {
  const rows = await db
    .select()
    .from(portals)
    .where(and(eq(portals.isPromo, true), isNull(portals.deletedAt)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Create the promo portal, or return the existing one — there is only
 * ever one. It has no trip dates: nothing about it expires, and the
 * purge job skips it explicitly.
 */
export async function createPromoPortal() {
  const existing = await getPromoPortal();
  if (existing) return [existing];
  return createPortal({
    name: "Explore Travel With Me",
    heroTitle: "Explore Travel With Me",
    heroSubtitle:
      "Sample itineraries, travel ideas and a taste of what I can plan for you — browse any time.",
    isPromo: true,
  });
}

export async function updatePortal(
  id: number,
  data: Partial<{
    name: string;
    departureDate: string;
    returnDate: string;
    keepUntil: string | null;
    heroTitle: string;
    heroSubtitle: string;
    heroImage: string;
    heroPreset: string;
    isActive: boolean;
    archivedAt: string;
  }>
) {
  return db.update(portals).set(data).where(eq(portals.id, id)).returning();
}

export async function archivePortal(id: number) {
  // Session rows are deliberately KEPT (per-portal offline PWA,
  // 2026-12-01): the portal page derives state=paused from
  // isActive=false only when the session still resolves — deleting
  // the rows here made archived portals read as "expired" to
  // installed apps instead. Access is still cut off live: the
  // portal page refuses inactive portals, and un-archiving lets the
  // existing cookie work again (same philosophy as banMember).

  await db.update(portalMagicLinks)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(portalMagicLinks.portalId, id), isNull(portalMagicLinks.usedAt), isNull(portalMagicLinks.revokedAt)));

  return db.update(portals)
    .set({ isActive: false, archivedAt: new Date().toISOString() })
    .where(eq(portals.id, id));
}

export async function softDeletePortal(id: number) {
  await db.delete(portalSessions).where(eq(portalSessions.portalId, id));
  await db.update(portalMagicLinks)
    .set({ revokedAt: new Date().toISOString() })
    .where(eq(portalMagicLinks.portalId, id));

  return db.update(portals)
    .set({ deletedAt: new Date().toISOString(), isActive: false })
    .where(eq(portals.id, id));
}

// ============================================
// MEMBER MANAGEMENT
// ============================================

export async function getPortalMembers(portalId: number) {
  return db.select().from(portalMembers)
    .where(and(eq(portalMembers.portalId, portalId), isNull(portalMembers.deletedAt)));
}

export async function addPortalMember(portalId: number, email: string, name?: string) {
  const normalizedEmail = email.toLowerCase().trim();

  // Upsert the person record (canonical, persists across portals)
  const person = await upsertPersonByEmail(normalizedEmail, name);

  const existing = await db.select().from(portalMembers)
    .where(and(eq(portalMembers.portalId, portalId), eq(portalMembers.email, normalizedEmail)))
    .limit(1);

  if (existing.length > 0) {
    if (existing[0].deletedAt || existing[0].name !== (name ?? existing[0].name) || existing[0].personId !== person.id) {
      await db.update(portalMembers)
        .set({
          deletedAt: null,
          name: name ?? existing[0].name,
          personId: person.id,
        })
        .where(eq(portalMembers.id, existing[0].id));
      // Ensure trip history exists
      await ensureTripHistory(portalId, person.id);
      return db.select().from(portalMembers).where(eq(portalMembers.id, existing[0].id)).limit(1);
    }
    return existing;
  }

  const inserted = await db.insert(portalMembers).values({
    portalId,
    email: normalizedEmail,
    name: name ?? null,
    personId: person.id,
  }).returning();

  // Record the trip in the person's history
  await ensureTripHistory(portalId, person.id);

  return inserted;
}

/**
 * Helper: ensure a person_trip_history row exists for (person, portal).
 * Carries the portal's name + dates so the history survives purge.
 */
async function ensureTripHistory(portalId: number, personId: number): Promise<void> {
  const portal = await getPortalById(portalId);
  if (!portal) return;
  await recordTrip(
    personId,
    portal.id,
    portal.name,
    portal.departureDate,
    portal.returnDate,
    null,
    null
  );
}

export async function removePortalMember(memberId: number) {
  const member = await db.select().from(portalMembers).where(eq(portalMembers.id, memberId)).limit(1);

  if (member.length > 0) {
    // Session rows are deliberately KEPT (per-portal offline PWA,
    // pwa R2): getPortalSessionState needs the row to tell a removed
    // member apart from a merely expired session, so the client app
    // knows to purge its offline cache — deleting the rows here made
    // removed travellers read as "expired" and keep the saved trip
    // forever. Access is still cut off immediately —
    // validatePortalSession checks membership live via
    // isMemberOfPortal, which requires deletedAt IS NULL, so a
    // lingering cookie stops working the moment the member is
    // removed (same philosophy as banMember). Keeping the row also
    // means re-adding the member lets the existing cookie work
    // again, like unban.
    await db.update(portalMagicLinks)
      .set({ revokedAt: new Date().toISOString() })
      .where(and(eq(portalMagicLinks.memberId, memberId), isNull(portalMagicLinks.usedAt), isNull(portalMagicLinks.revokedAt)));
  }

  return db.update(portalMembers)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(portalMembers.id, memberId));
}

export async function isMemberOfPortal(memberId: number, portalId: number): Promise<boolean> {
  const result = await db.select().from(portalMembers)
    .where(and(
      eq(portalMembers.id, memberId),
      eq(portalMembers.portalId, portalId),
      eq(portalMembers.status, "active"),
      isNull(portalMembers.deletedAt)
    ))
    .limit(1);
  return result.length > 0;
}

// ============================================
// BAN / UNBAN (Phase 7.6.7)
// ============================================

/**
 * Ban a member: revoke all live access immediately, block new links.
 * banned ≠ deleted — the member stays visible in admin and can be unbanned.
 * Called by banMemberAction.
 */
export async function banMember(memberId: number, reason?: string): Promise<void> {
  const now = new Date().toISOString();

  await db.update(portalMembers)
    .set({
      status: "banned",
      bannedAt: now,
      banReason: reason ?? null,
      linkRevokedAt: now,
    })
    .where(eq(portalMembers.id, memberId));

  // Session rows are deliberately KEPT (per-portal offline PWA,
  // 2026-12-01): getPortalSessionState needs the row to tell a banned
  // member apart from a merely expired session, so the client app
  // knows to purge its offline cache. Access is still cut off
  // immediately — validatePortalSession checks membership live via
  // isMemberOfPortal, so a lingering cookie stops working the moment
  // the status flips. Keeping the row also means pause/resume
  // (ban/unban) works with the client's existing cookie instead of
  // forcing a fresh magic link.

  // Revoke all unused magic links for this member.
  await db.update(portalMagicLinks)
    .set({ revokedAt: now })
    .where(and(
      eq(portalMagicLinks.memberId, memberId),
      isNull(portalMagicLinks.usedAt),
      isNull(portalMagicLinks.revokedAt)
    ));
}

/**
 * Unban a member: restore active status.
 * Deliberately does NOT resurrect old links or sessions — Myah should
 * re-send a fresh magic link after unbanning.
 */
export async function unbanMember(memberId: number): Promise<void> {
  await db.update(portalMembers)
    .set({
      status: "active",
      bannedAt: null,
      banReason: null,
      linkRevokedAt: null,
    })
    .where(eq(portalMembers.id, memberId));
}

// ============================================
// MAGIC LINK MANAGEMENT
// ============================================

// Tokens and portal session IDs are stored SHA-256 hashed: the database
// alone should not hand out live client links. Callers always work with
// the raw value (emailed link, session cookie); only the hash is at rest.
export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/**
 * Sessions live in PER-PORTAL cookies, so a client with two portals
 * (a trip portal and the promo portal, say) can be signed into both
 * in one browser instead of each link kicking out the other portal.
 * The bare "portal_session" cookie is the legacy name from before
 * per-portal cookies existed; readers still accept it so a deploy
 * doesn't sign every client out.
 */
export const LEGACY_PORTAL_SESSION_COOKIE = "portal_session";

export function portalSessionCookieName(portalId: number): string {
  // Preview shares the production hostname (different port); suffix
  // keeps preview client sessions from colliding with real ones.
  const suffix = process.env.APP_ENV === "preview" ? "_preview" : "";
  return `portal_session_${portalId}${suffix}`;
}

export function isPortalSessionCookieName(name: string): boolean {
  return name === LEGACY_PORTAL_SESSION_COOKIE || /^portal_session_\d+(_preview)?$/.test(name);
}

/**
 * The public base URL for redirects. Behind the Tailscale Funnel the
 * request's own URL carries the internal origin (localhost:3000), so
 * browser redirects must be built from SITE_URL whenever it is set —
 * otherwise clients get sent to "localhost" on their own device.
 */
export function getPublicBaseUrl(reqUrl: string, siteUrl?: string | null): string {
  const site = (siteUrl ?? process.env.SITE_URL ?? "").replace(/\/+$/, "");
  if (site) return site;
  return new URL(reqUrl).origin;
}

export function getMagicLinkExpiry(portal: {
  returnDate?: string | null;
  isPromo?: boolean | null;
}): Date {
  // The promo portal is permanent: its links (and the sessions they
  // create) effectively never expire. A century out stands in for
  // "never" in a NOT NULL column.
  if (portal.isPromo) {
    const never = new Date();
    never.setFullYear(never.getFullYear() + 100);
    return never;
  }
  if (portal.returnDate) {
    const expiry = new Date(portal.returnDate + "T23:59:59");
    expiry.setDate(expiry.getDate() + 3);
    return expiry;
  }
  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 30);
  return fallback;
}

export async function generateMagicLink(
  portalId: number,
  memberId: number,
  ipAddress?: string,
  userAgent?: string
): Promise<string | null> {
  const portal = await getPortalById(portalId);
  if (!portal) return null;

  const belongsToPortal = await isMemberOfPortal(memberId, portalId);
  if (!belongsToPortal) return null;

  const token = await createMagicLinkRow(portal, memberId, ipAddress, userAgent);
  await revokeOtherMagicLinks(memberId, token);
  return token;
}

/** Insert a fresh link row without touching the member's other links. */
async function createMagicLinkRow(
  portal: { id: number; returnDate?: string | null; isPromo?: boolean | null },
  memberId: number,
  ipAddress?: string,
  userAgent?: string
): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = getMagicLinkExpiry(portal).toISOString();

  await db.insert(portalMagicLinks).values({
    portalId: portal.id,
    memberId,
    token: hashToken(token),
    expiresAt,
    ipAddress: ipAddress ?? null,
    userAgent: userAgent ?? null,
  });

  return token;
}

/**
 * Revoke all of the member's live links except the given one. A fresh
 * link supersedes ALL earlier links, including ones already clicked —
 * links are reusable, so without this a resend (e.g. because a link
 * went to the wrong inbox) would leave the old one working alongside
 * the new one.
 *
 * Note: revoking links does not end sessions already created from
 * them — a client mid-trip keeps access when a fresh link is sent
 * for another device. Ban is the remedy that kills sessions
 * immediately (see banMember).
 */
async function revokeOtherMagicLinks(
  memberId: number,
  keepToken: string
): Promise<void> {
  await db.update(portalMagicLinks)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(
      eq(portalMagicLinks.memberId, memberId),
      isNull(portalMagicLinks.revokedAt),
      ne(portalMagicLinks.token, hashToken(keepToken))
    ));
}

export async function validateMagicLink(token: string) {
  // Links are reusable until they expire or are revoked: a client
  // must be able to re-open the email and click again (another
  // browser, a mail-app handoff, months later for the promo portal).
  // usedAt only records the first use — it does not invalidate.
  const result = await db.select().from(portalMagicLinks)
    .where(and(
      eq(portalMagicLinks.token, hashToken(token)),
      isNull(portalMagicLinks.revokedAt)
    ))
    .limit(1);

  if (result.length === 0) return null;

  const link = result[0];

  if (new Date(link.expiresAt) < new Date()) {
    return null;
  }

  // Ban enforcement: even if a link wasn't explicitly revoked (e.g. banned
  // after issue), reject it if the member is not currently active.
  const stillMember = await isMemberOfPortal(link.memberId, link.portalId);
  if (!stillMember) return null;

  return link;
}

export async function consumeMagicLink(token: string) {
  const link = await validateMagicLink(token);
  if (!link) return null;

  await db.update(portalMagicLinks)
    .set({ usedAt: new Date().toISOString() })
    .where(eq(portalMagicLinks.id, link.id));

  const portal = await getPortalById(link.portalId);

  // One expiry rule for links and the sessions they create — the
  // promo portal's sessions never expire either (see getMagicLinkExpiry).
  const sessionExpiry = getMagicLinkExpiry(portal ?? {});

  const sessionId = crypto.randomBytes(32).toString("base64url");

  await db.insert(portalSessions).values({
    id: hashToken(sessionId),
    portalId: link.portalId,
    memberId: link.memberId,
    expiresAt: sessionExpiry.toISOString(),
  });

  await logActivity({
    userId: null,
    actionType: "portal_access",
    entityType: "portal",
    entityId: link.portalId,
    details: `Magic link consumed for member ${link.memberId}`,
  });

  return {
    sessionId,
    portalId: link.portalId,
    memberId: link.memberId,
  };
}

/**
 * Queue a fresh magic-link email for ONE member. Returns false without
 * changing anything when the member's email is suppressed — the check has
 * to happen BEFORE generateMagicLink, because generating revokes the
 * member's previous link. Checking later (at queue time) would leave the
 * client with no working link and no email telling them anything.
 */
// ============================================
// SENDING MAGIC LINKS (guarded, per-member)
// ============================================

export type SendMagicLinkResult =
  | { status: "sent" }
  | { status: "cooldown"; secondsAgo: number }
  | { status: "suppressed" }
  | { status: "failed" };

export interface SendLinksSummary {
  sent: number[];
  cooldown: { memberId: number; secondsAgo: number }[];
  suppressed: number[];
  failed: number[];
}

/**
 * A fresh link revokes the member's earlier links, so an accidental
 * double-send (auto-invite on add, then a manual resend seconds
 * later) kills the first email's link before the client can open
 * it — the 2026-11-29 incident. Refuse a resend while the current
 * unopened link is younger than this. Tokens are hashed at rest, so
 * the same link can never be re-sent; refusing is the only safe
 * option.
 */
export const MAGIC_LINK_RESEND_COOLDOWN_SECONDS = 60;

/** SQLite CURRENT_TIMESTAMP is UTC "YYYY-MM-DD HH:MM:SS" (no zone);
 * app-written stamps are ISO with Z. Treat zone-less as UTC. */
export function parseDbTimestamp(value: string): Date {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + "Z");
}

export interface MemberLinkInfo {
  memberId: number;
  /** ISO timestamp of the current live link's creation, if any. */
  lastSentAt: string | null;
  /** ISO timestamp of the current link's first use, if opened. */
  openedAt: string | null;
  /** ISO timestamp when the current link stops working. */
  expiresAt: string | null;
  hasLink: boolean;
}

/** Latest live (unrevoked) link per member of a portal. */
export async function getMemberLinkInfo(
  portalId: number
): Promise<Map<number, MemberLinkInfo>> {
  const links = await db.select().from(portalMagicLinks)
    .where(and(
      eq(portalMagicLinks.portalId, portalId),
      isNull(portalMagicLinks.revokedAt)
    ))
    .orderBy(desc(portalMagicLinks.id));
  const map = new Map<number, MemberLinkInfo>();
  for (const link of links) {
    if (!map.has(link.memberId)) {
      map.set(link.memberId, {
        memberId: link.memberId,
        lastSentAt: link.createdAt
          ? parseDbTimestamp(link.createdAt).toISOString()
          : null,
        openedAt: link.usedAt ?? null,
        expiresAt: link.expiresAt ?? null,
        hasLink: true,
      });
    }
  }
  return map;
}

export async function sendMagicLinkToMember(
  portalId: number,
  memberId: number
): Promise<SendMagicLinkResult> {
  const portal = await getPortalById(portalId);
  if (!portal) return { status: "failed" };

  const members = await getPortalMembers(portalId);
  const member = members.find((m) => m.id === memberId);
  if (!member) return { status: "failed" };
  // Banned members get no links (ban already revoked theirs).
  if (member.status !== "active") return { status: "failed" };

  if (await isEmailSuppressed(member.email)) {
    console.log(`Magic link email suppressed, link not regenerated: ${member.email}`);
    return { status: "suppressed" };
  }

  // Cooldown check + fresh link insert in ONE transaction, so two
  // near-simultaneous sends can't both slip past the cooldown.
  // Cooldown rule: don't revoke a link the client hasn't had a fair
  // chance to open. Only an unopened live link blocks a resend —
  // once opened, the client holds a session and a fresh link is
  // for next time.
  const expiresAt = getMagicLinkExpiry(portal).toISOString();
  const token = crypto.randomBytes(32).toString("base64url");
  let cooldownSeconds: number | null = null;
  db.transaction((tx) => {
    const live = tx.select().from(portalMagicLinks)
      .where(and(
        eq(portalMagicLinks.memberId, member.id),
        isNull(portalMagicLinks.revokedAt)
      ))
      .orderBy(desc(portalMagicLinks.id))
      .limit(1)
      .all();
    if (live.length > 0 && !live[0].usedAt && live[0].createdAt) {
      const ageMs = Date.now() - parseDbTimestamp(live[0].createdAt).getTime();
      if (ageMs < MAGIC_LINK_RESEND_COOLDOWN_SECONDS * 1000) {
        cooldownSeconds = Math.max(0, Math.floor(ageMs / 1000));
        return;
      }
    }
    tx.insert(portalMagicLinks).values({
      portalId,
      memberId: member.id,
      token: hashToken(token),
      expiresAt,
      ipAddress: null,
      userAgent: null,
    }).run();
  });
  if (cooldownSeconds !== null) {
    return { status: "cooldown", secondsAgo: cooldownSeconds };
  }

  const linkUrl = `${process.env.SITE_URL || "http://localhost:3000"}/portal/access/${token}`;
  // Promo portal links never expire — the email says so instead of
  // printing a date a century out. The date label's timezone is
  // pinned to America/Toronto inside formatExpiryLabel.
  const expiresOnLabel = portal.isPromo
    ? null
    : formatExpiryLabel(getMagicLinkExpiry(portal));
  // The email wears the site's current identity (Settings): brand
  // colour, site name, social URLs, and Myah's editable wording.
  const [copy, identity] = await Promise.all([getInviteCopy(), loadEmailIdentity()]);
  const email = magicLinkEmail(member.name, portal.name, linkUrl, expiresOnLabel, identity.primaryColor, {
    copy,
    siteName: identity.siteName,
    heroPhoto: identity.heroPhoto,
    instagramUrl: identity.instagramUrl,
    youtubeUrl: identity.youtubeUrl,
  });
  let id: number | null = null;
  try {
    id = await queueEmail({
      toEmail: member.email,
      subject: email.subject,
      body: email.html,
    });
  } catch (err) {
    console.error("Failed to queue magic link email:", err);
  }
  if (id === null) {
    // The email never went out, so the fresh link must not stand:
    // remove it so the member's status stays honest and an
    // immediate retry isn't blocked by the cooldown. The member's
    // previous link was NOT revoked (revocation happens only after
    // a successful queue accept, below), so a failed resend never
    // strands a client whose old link still works.
    await db.delete(portalMagicLinks)
      .where(eq(portalMagicLinks.token, hashToken(token)));
    return { status: "failed" };
  }
  // The email is queued: only now does the new link supersede the
  // member's earlier links.
  await revokeOtherMagicLinks(member.id, token);
  return { status: "sent" };
}

/** Send fresh links to a chosen subset of a portal's members. */
export async function sendMagicLinksToMembers(
  portalId: number,
  memberIds: number[]
): Promise<SendLinksSummary> {
  const summary: SendLinksSummary = {
    sent: [],
    cooldown: [],
    suppressed: [],
    failed: [],
  };
  // Banned members are excluded silently: they get no links, and
  // the admin doesn't need a failure line for someone they banned.
  const members = await getPortalMembers(portalId);
  const activeIds = new Set(
    members.filter((m) => m.status === "active").map((m) => m.id)
  );
  for (const memberId of [...new Set(memberIds)]) {
    if (!activeIds.has(memberId)) continue;
    const result = await sendMagicLinkToMember(portalId, memberId);
    if (result.status === "sent") summary.sent.push(memberId);
    else if (result.status === "cooldown") {
      summary.cooldown.push({ memberId, secondsAgo: result.secondsAgo });
    } else if (result.status === "suppressed") summary.suppressed.push(memberId);
    else summary.failed.push(memberId);
  }
  return summary;
}

export async function sendMagicLinkEmails(
  portalId: number
): Promise<SendLinksSummary> {
  const members = await getPortalMembers(portalId);
  return sendMagicLinksToMembers(portalId, members.map((m) => m.id));
}

// ============================================
// NOTICES
// ============================================

/**
 * Is a notice's auto-expire time in the past? Accepts both the ISO
 * strings the app writes and SQLite CURRENT_TIMESTAMP format.
 * No expires_at = never expires.
 */
export function isNoticeExpired(
  expiresAt: string | null | undefined,
  now: number = Date.now()
): boolean {
  if (!expiresAt) return false;
  const iso = expiresAt.includes("T") ? expiresAt : `${expiresAt.replace(" ", "T")}Z`;
  const t = new Date(iso).getTime();
  return !Number.isNaN(t) && t <= now;
}

export async function getPortalNotices(
  portalId: number,
  options?: { includeExpired?: boolean; includeGlobal?: boolean }
) {
  // Global announcements (parity fix slice C): a notice flagged
  // isGlobalAnnouncement shows on EVERY portal's wall. Wall reads
  // opt in with includeGlobal; the managers keep the default so a
  // portal's notice list only ever shows its own notices.
  // Risky fix (pass1-itinerary R7): a global announcement is
  // withdrawn from other walls once its HOME portal is soft-deleted
  // — deleting a portal withdraws its announcements. Archiving the
  // home portal (isActive=false) deliberately does NOT withdraw
  // them: archive is a reversible pause, and un-archiving must not
  // need to resurrect notices. The portal's own notices on its own
  // wall are unchanged (a deleted portal's wall is unreachable).
  const rows = options?.includeGlobal
    ? (
        await db
          .select({ notice: portalNotices })
          .from(portalNotices)
          .innerJoin(portals, eq(portals.id, portalNotices.portalId))
          .where(
            and(
              or(
                eq(portalNotices.portalId, portalId),
                and(
                  eq(portalNotices.isGlobalAnnouncement, true),
                  isNull(portals.deletedAt)
                )
              ),
              isNull(portalNotices.deletedAt)
            )
          )
          .orderBy(desc(portalNotices.isPinned), desc(portalNotices.createdAt), desc(portalNotices.id))
      ).map((r) => r.notice)
    : await db.select().from(portalNotices)
        .where(and(eq(portalNotices.portalId, portalId), isNull(portalNotices.deletedAt)))
        .orderBy(desc(portalNotices.isPinned), desc(portalNotices.createdAt), desc(portalNotices.id));
  // Auto-expire (0044) is a read filter: expired notices vanish from
  // the client wall and previews, but the /m manager still lists
  // them (includeExpired) so they can be edited or deleted.
  if (options?.includeExpired) return rows;
  return rows.filter((r) => !isNoticeExpired(r.expiresAt));
}

/**
 * Post a notice to a portal's wall. Emailing travellers is OPT-IN:
 * by default the notice only appears on the wall. When
 * `emailTravellers` is set, every active member gets the notice by
 * email (queued with a per-notice dedupe key, so a retried post can
 * never double-email). A global announcement is an explicit blast
 * and always emails. The notice row is inserted first; a queueing
 * failure never fails the post — it is reported via `emailsQueued`.
 */
export async function createPortalNotice(
  portalId: number,
  data: {
    title: string;
    content: string;
    isPinned?: boolean;
    isGlobalAnnouncement?: boolean;
    /** ISO timestamp; the notice leaves the wall after this. */
    expiresAt?: string | null;
    /** Urgent: attention email on first post + Important badge. */
    isUrgent?: boolean;
  },
  options?: { emailTravellers?: boolean }
) {
  const notice = await db.insert(portalNotices).values({
    portalId,
    title: data.title,
    content: data.content,
    isPinned: data.isPinned ?? false,
    isGlobalAnnouncement: data.isGlobalAnnouncement ?? false,
    expiresAt: data.expiresAt ?? null,
    isUrgent: data.isUrgent ?? false,
  }).returning();
  const noticeRow = notice[0];

  let emailsQueued = 0;
  try {
    const identity = await loadEmailIdentity();
    if (data.isGlobalAnnouncement) {
      const allMembers = await db.select().from(portalMembers).where(isNull(portalMembers.deletedAt));
      const seenEmails = new Set<string>();
      const emails = [];
      for (const member of allMembers) {
        if (member.optOutGlobalAnnouncement) continue;
        const normalizedEmail = member.email.toLowerCase();
        if (seenEmails.has(normalizedEmail)) continue;
        seenEmails.add(normalizedEmail);

        const email = globalAnnouncementEmail(member.name, data.title, data.content, identity.siteName, unsubscribeUrlFor(member.email));
        emails.push({
          toEmail: member.email,
          subject: email.subject,
          body: email.html,
          dedupeKey: `global-notice:${noticeRow.id}:${normalizedEmail}`,
        });
      }
      emailsQueued = (await queueBulkEmails(emails)).length;
    } else if (options?.emailTravellers) {
      const portal = await getPortalById(portalId);
      if (portal) {
        const members = await getPortalMembers(portalId);
        const emails = [];
        for (const member of members) {
          // Banned/paused members can't open the portal — don't mail
          // them the notice content either.
          if (member.status !== "active") continue;
          const portalUrl = `${process.env.SITE_URL || "http://localhost:3000"}/portal/${portal.slug}`;
          const email = portalNoticeEmail(member.name, portal.name, data.title, data.content, portalUrl, identity.siteName, { urgent: data.isUrgent ?? false });
          emails.push({
            toEmail: member.email,
            subject: email.subject,
            body: email.html,
            dedupeKey: `portal-notice:${noticeRow.id}:member:${member.id}`,
          });
        }
        emailsQueued = (await queueBulkEmails(emails)).length;
      }
    }
  } catch (error) {
    // The notice is posted either way; email is best-effort.
    console.error("Failed to queue notice emails:", error);
  }

  return { notice: noticeRow, emailsQueued };
}

// ============================================
// DOCUMENTS
// ============================================

export async function getPortalDocuments(portalId: number) {
  return db.select().from(portalDocuments)
    .where(and(eq(portalDocuments.portalId, portalId), isNull(portalDocuments.deletedAt)))
    .orderBy(desc(portalDocuments.uploadedAt));
}

export async function addPortalDocument(
  portalId: number,
  data: { title: string; filePath: string; fileName: string; fileType: string }
) {
  return db.insert(portalDocuments).values({
    portalId,
    title: data.title,
    filePath: data.filePath,
    fileName: data.fileName,
    fileType: data.fileType,
  }).returning();
}

// ============================================
// FAQS
// ============================================

export async function getPortalFaqs(portalId: number) {
  return db.select().from(portalFaqs)
    .where(and(eq(portalFaqs.portalId, portalId), isNull(portalFaqs.deletedAt)))
    .orderBy(portalFaqs.createdAt);
}

export async function addPortalFaq(
  portalId: number,
  data: { question: string; answer: string }
) {
  return db.insert(portalFaqs).values({
    portalId,
    question: data.question,
    answer: data.answer,
  }).returning();
}

// ============================================
// SESSION VALIDATION
// ============================================

export type PortalSessionState = "ok" | "expired" | "banned" | "removed";

/**
 * Discriminated session state for the per-portal offline PWA
 * (2026-12-01). validatePortalSession collapses every failure to
 * null, but the offline client must treat them differently:
 * "expired" keeps the saved trip readable, "banned" and "removed"
 * purge it.
 *
 * Order matters: a banned or removed member reports that state even
 * when their session has also expired, so the purge signal is never
 * masked. banMember and removePortalMember keep session rows for
 * exactly this lookup (see there).
 */
export async function getPortalSessionState(
  sessionId: string | undefined,
  portal: { id: number } | null
): Promise<{
  state: PortalSessionState;
  session?: typeof portalSessions.$inferSelect;
}> {
  if (!sessionId) return { state: "expired" };

  // Include expired rows: an expired session is still evidence of
  // who held it, which is how a ban is detected after the fact.
  const result = await db.select().from(portalSessions)
    .where(eq(portalSessions.id, hashToken(sessionId)))
    .limit(1);

  if (result.length === 0) return { state: "expired" };

  const session = result[0];

  // A session minted for a different portal never counts here.
  if (portal && session.portalId !== portal.id) {
    return { state: "expired", session };
  }

  const memberRows = await db.select().from(portalMembers)
    .where(and(
      eq(portalMembers.id, session.memberId),
      eq(portalMembers.portalId, session.portalId)
    ))
    .limit(1);

  // Removed (soft-deleted, or the member row is gone entirely): the
  // device must purge its offline copy (pwa R2). Checked before
  // expiry, like banned, so the purge signal is never masked by an
  // also-expired session. removePortalMember keeps the session row
  // for exactly this lookup.
  if (!memberRows[0] || memberRows[0].deletedAt) {
    return { state: "removed", session };
  }

  if (memberRows[0]?.status === "banned") {
    return { state: "banned", session };
  }

  if (new Date(session.expiresAt) < new Date()) {
    return { state: "expired", session };
  }

  const stillMember = await isMemberOfPortal(session.memberId, session.portalId);
  if (!stillMember) return { state: "expired", session };

  return { state: "ok", session };
}

export async function validatePortalSession(sessionId: string) {
  const result = await db.select().from(portalSessions)
    .where(eq(portalSessions.id, hashToken(sessionId)))
    .limit(1);

  if (result.length === 0) return null;

  const session = result[0];

  if (new Date(session.expiresAt) < new Date()) {
    return null;
  }

  // Ban enforcement: a lingering cookie stops working the moment the member
  // is banned. Reads status live so the ban takes effect without waiting for
  // session cleanup.
  const stillMember = await isMemberOfPortal(session.memberId, session.portalId);
  if (!stillMember) return null;

  return session;
}

export async function destroyPortalSession(sessionId: string) {
  return db.delete(portalSessions).where(eq(portalSessions.id, hashToken(sessionId)));
}
