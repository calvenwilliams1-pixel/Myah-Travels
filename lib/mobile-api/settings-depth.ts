// Settings depth for /m (parity fix slice G, 2026-12-01).
// Wording studio, tag management, certifications, email queue,
// stale-entity prune, and password change — the desktop-only
// settings surfaces, mirrored over the SAME libs and storage the
// desktop admin uses (wording registry + settings table,
// lib/content + lib/tags/aliases, certifications table,
// lib/email queue, suggestion entities, lib/auth). No new send
// paths, no new storage: phone and computer edit the same rows.

import { z } from "zod";
import { and, asc, eq, isNull, lt, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { certifications, entities, settings, users } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { parseStrict } from "./portals";
import { logActivity } from "@/lib/logging";
import { setSetting } from "@/lib/settings";
import {
  WORDING_BY_KEY,
  WORDING_GROUPS,
  WORDING_REGISTRY,
  resolveAllWording,
  validateWordingValue,
} from "@/lib/wording/registry";
import { loadWordingOverrides } from "@/lib/wording";
import { getAllTagsWithCounts, renameTag, toggleTagFavourite } from "@/lib/content";
import {
  createAlias,
  deleteCanonicalSafe,
  getAliasMap,
  mergeTagsWithAliases,
  removeAlias,
} from "@/lib/tags/aliases";
import { addCertification, deleteCertification } from "@/lib/settings";
import { getEmailQueueCounts, getFailedEmails, retryFailedEmails } from "@/lib/email";
import { deleteEntity, deleteEntityIfStale } from "@/lib/suggestions/entities";
import {
  getCurrentSessionId,
  hashPassword,
  invalidateOtherUserSessions,
  revokeTrustedDevices,
  verifyPassword,
} from "@/lib/auth";
import { revokePasswordResetTokens } from "@/lib/auth/password-reset";
import {
  clearPasswordChangeAttempts,
  getPasswordChangeLockout,
  recordFailedPasswordChangeAttempt,
} from "@/lib/auth/password-change-attempts";

export { resetPasswordAttempts } from "@/lib/auth/password-change-attempts";

// ---------------------------------------------------------------------
// Wording studio ("Words clients read")
// ---------------------------------------------------------------------

export interface MobileWordingEntry {
  key: string;
  group: string;
  label: string;
  helper: string | null;
  behaviourNote: boolean;
  value: string;
  defaultValue: string;
  hasOverride: boolean;
  maxLength: number;
  multiline: boolean;
  allowedTokens: string[];
  requiredTokens: string[];
  appearsAt: string[];
}

export interface MobileWordingList {
  groups: { id: string; title: string; intro: string }[];
  entries: MobileWordingEntry[];
}

export async function listWordingForMobile(): Promise<MobileWordingList> {
  const overrides = await loadWordingOverrides();
  const resolved = resolveAllWording(overrides);
  return {
    groups: WORDING_GROUPS.map((g) => ({ id: g.id, title: g.title, intro: g.intro })),
    entries: WORDING_REGISTRY.map((entry) => {
      const stored = overrides[entry.settingsKey];
      return {
        key: entry.key,
        group: entry.group,
        label: entry.label,
        helper: entry.helper ?? null,
        behaviourNote: entry.behaviourNote ?? false,
        value: resolved[entry.key],
        defaultValue: entry.defaultValue,
        hasOverride: stored !== undefined && stored.trim() !== "",
        maxLength: entry.maxLength,
        multiline: entry.multiline,
        allowedTokens: entry.allowedTokens,
        requiredTokens: entry.requiredTokens,
        appearsAt: entry.appearsAt,
      };
    }),
  };
}

const wordingPatchSchema = z
  .object({
    key: z.string().min(1).max(80),
    // Empty value = reset to the standard words (desktop semantics).
    value: z.string().max(2000),
  })
  .strict();
export type WordingPatchInput = z.infer<typeof wordingPatchSchema>;

export function parseWordingPatch(body: unknown): WordingPatchInput {
  return parseStrict(wordingPatchSchema, body);
}

/**
 * Save one wording field — the desktop saveWordingField semantics
 * exactly: empty deletes the override (standard words return),
 * validation errors come back in plain words, nothing stored.
 */
export async function saveWordingForMobile(
  input: WordingPatchInput,
  userId: number
): Promise<{ status: number; payload: unknown }> {
  const entry = WORDING_BY_KEY[input.key];
  if (!entry) {
    throw new MobileApiError(404, "not_found", "That field is not on this page.");
  }
  if (input.value.trim() === "") {
    await db.delete(settings).where(eq(settings.key, entry.settingsKey));
    await logActivity({
      userId,
      actionType: "update",
      entityType: "settings",
      entityId: 0,
      details: `Wording reset to standard: ${entry.key}`,
    });
    return {
      status: 200,
      payload: { key: entry.key, value: entry.defaultValue, hasOverride: false },
    };
  }
  const error = validateWordingValue(entry, input.value);
  if (error) {
    throw new MobileApiError(400, "validation", error, { value: error });
  }
  await setSetting(entry.settingsKey, input.value);
  await logActivity({
    userId,
    actionType: "update",
    entityType: "settings",
    entityId: 0,
    details: `Wording edited: ${entry.key}`,
  });
  return {
    status: 200,
    payload: { key: entry.key, value: input.value, hasOverride: true },
  };
}

// ---------------------------------------------------------------------
// Tag management (rename / merge / aliases / favourite / delete)
// ---------------------------------------------------------------------

export interface MobileTag {
  id: number;
  name: string;
  slug: string;
  isFavourite: boolean;
  usageCount: number;
  photoCount: number;
  isAliasOf: { id: number; name: string; slug: string } | null;
  aliasesOf: { id: number; name: string; slug: string }[];
}

export async function listTagsForMobile(): Promise<{ tags: MobileTag[] }> {
  const [tags, aliasMap] = await Promise.all([getAllTagsWithCounts(), getAliasMap()]);
  return {
    tags: tags.map((tag) => {
      const aliasEntry = aliasMap.get(tag.id);
      return {
        id: tag.id,
        name: tag.name,
        slug: tag.slug,
        isFavourite: tag.isFavourite ?? false,
        usageCount: tag.usageCount ?? 0,
        photoCount: tag.photoCount ?? 0,
        isAliasOf: aliasEntry?.isAliasOf ?? null,
        aliasesOf: aliasEntry?.aliasesOf ?? [],
      };
    }),
  };
}

const tagActionSchema = z
  .object({
    action: z.enum([
      "rename",
      "merge",
      "toggleFavourite",
      "delete",
      "addAlias",
      "removeAlias",
    ]),
    tagId: z.number().int().positive().optional(),
    newName: z.string().trim().min(1).max(80).optional(),
    sourceId: z.number().int().positive().optional(),
    targetId: z.number().int().positive().optional(),
    aliasId: z.number().int().positive().optional(),
    canonicalId: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const need = (field: string, present: boolean) => {
      if (!present) {
        ctx.addIssue({ code: "custom", path: [field], message: "Something is missing. Please try again." });
      }
    };
    if (v.action === "rename") {
      need("tagId", v.tagId !== undefined);
      need("newName", v.newName !== undefined);
    }
    if (v.action === "merge") {
      need("sourceId", v.sourceId !== undefined);
      need("targetId", v.targetId !== undefined);
    }
    if (v.action === "toggleFavourite" || v.action === "delete") {
      need("tagId", v.tagId !== undefined);
    }
    if (v.action === "addAlias") {
      need("aliasId", v.aliasId !== undefined);
      need("canonicalId", v.canonicalId !== undefined);
    }
    if (v.action === "removeAlias") {
      need("aliasId", v.aliasId !== undefined);
    }
  });
export type TagActionInput = z.infer<typeof tagActionSchema>;

export function parseTagAction(body: unknown): TagActionInput {
  return parseStrict(tagActionSchema, body);
}

function tagResultError(error: string): never {
  throw new MobileApiError(400, "validation", error);
}

/** One tag action — the desktop tags page actions, same libs. */
export async function runTagActionForMobile(
  input: TagActionInput
): Promise<{ status: number; payload: unknown }> {
  switch (input.action) {
    case "rename": {
      const result = await renameTag(input.tagId!, input.newName!);
      if ("error" in result && result.error) tagResultError(result.error);
      break;
    }
    case "merge": {
      const result = await mergeTagsWithAliases(input.sourceId!, input.targetId!);
      if ("error" in result && result.error) tagResultError(result.error);
      break;
    }
    case "toggleFavourite": {
      await toggleTagFavourite(input.tagId!);
      break;
    }
    case "delete": {
      const result = await deleteCanonicalSafe(input.tagId!);
      if ("error" in result && result.error) tagResultError(result.error);
      break;
    }
    case "addAlias": {
      const result = await createAlias(input.aliasId!, input.canonicalId!);
      if ("error" in result && result.error) tagResultError(result.error);
      break;
    }
    case "removeAlias": {
      const result = await removeAlias(input.aliasId!);
      if ("error" in result && result.error) tagResultError(result.error);
      break;
    }
  }
  const list = await listTagsForMobile();
  return { status: 200, payload: { ok: true, tags: list.tags } };
}

// ---------------------------------------------------------------------
// Certifications (desktop: add + delete; visible rows only)
// ---------------------------------------------------------------------

export interface MobileCertification {
  id: number;
  title: string;
  organization: string | null;
  yearEarned: string | null;
  imagePath: string | null;
}

/**
 * Desktop parity: the admin settings page lists getCertifications()
 * (visible, not deleted, display order) and offers add + delete.
 * There is no edit, no visibility toggle, and no image upload UI on
 * desktop today, so the phone mirrors add + delete only.
 */
export async function listCertificationsForMobile(): Promise<{
  certifications: MobileCertification[];
}> {
  const rows = await db
    .select()
    .from(certifications)
    .where(and(isNull(certifications.deletedAt), eq(certifications.isVisible, true)))
    .orderBy(asc(certifications.displayOrder), asc(certifications.id));
  return {
    certifications: rows.map((r) => ({
      id: r.id,
      title: r.title,
      organization: r.organization,
      yearEarned: r.yearEarned,
      imagePath: r.imagePath,
    })),
  };
}

const certActionSchema = z
  .object({
    action: z.enum(["add", "delete"]),
    title: z.string().trim().min(1).max(120).optional(),
    organization: z.string().trim().max(120).optional(),
    yearEarned: z.string().trim().max(4).optional(),
    id: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.action === "add" && !v.title) {
      ctx.addIssue({ code: "custom", path: ["title"], message: "Give it a title." });
    }
    if (v.action === "add" && v.yearEarned && !/^\d{4}$/.test(v.yearEarned)) {
      ctx.addIssue({
        code: "custom",
        path: ["yearEarned"],
        message: "Year must be 4 digits (e.g., 2026)",
      });
    }
    if (v.action === "delete" && v.id === undefined) {
      ctx.addIssue({ code: "custom", path: ["id"], message: "Something is missing. Please try again." });
    }
  });
export type CertActionInput = z.infer<typeof certActionSchema>;

export function parseCertAction(body: unknown): CertActionInput {
  return parseStrict(certActionSchema, body);
}

export async function runCertActionForMobile(
  input: CertActionInput,
  userId: number
): Promise<{ status: number; payload: unknown }> {
  if (input.action === "add") {
    await addCertification({
      title: input.title!,
      organization: input.organization || undefined,
      yearEarned: input.yearEarned || undefined,
    });
    await logActivity({
      userId,
      actionType: "create",
      entityType: "certification",
      details: `Added certification: ${input.title}`,
    });
  } else {
    await deleteCertification(input.id!);
    await logActivity({
      userId,
      actionType: "delete",
      entityType: "certification",
      entityId: input.id,
      details: "Deleted certification",
    });
  }
  const list = await listCertificationsForMobile();
  return { status: 200, payload: { ok: true, certifications: list.certifications } };
}

// ---------------------------------------------------------------------
// Email queue (counts + failed list + retry all — desktop parity)
// ---------------------------------------------------------------------

export interface MobileEmailQueue {
  counts: { pending: number; processing: number; sent: number; failed: number; expired: number };
  failed: {
    id: number;
    toEmail: string;
    subject: string;
    attempts: number;
    errorMessage: string | null;
    createdAt: string | null;
  }[];
}

export async function getEmailQueueForMobile(): Promise<MobileEmailQueue> {
  const [counts, failed] = await Promise.all([getEmailQueueCounts(), getFailedEmails()]);
  return {
    counts,
    failed: failed.map((e) => ({
      id: e.id,
      toEmail: e.toEmail,
      subject: e.subject,
      attempts: e.attempts ?? 0,
      errorMessage: e.errorMessage,
      createdAt: e.createdAt,
    })),
  };
}

/** Retry all failed — moves them back to pending for the send job. */
export async function retryEmailQueueForMobile(): Promise<{
  status: number;
  payload: unknown;
}> {
  const count = await retryFailedEmails();
  const queue = await getEmailQueueForMobile();
  return {
    status: 200,
    payload: {
      ok: true,
      retried: count,
      message:
        count > 0
          ? `${count} failed email${count === 1 ? "" : "s"} moved back to the queue. They'll go out on the next send run.`
          : "No failed emails to retry.",
      counts: queue.counts,
      failed: queue.failed,
    },
  };
}

// ---------------------------------------------------------------------
// Stale suggestion entities (used once, untouched 90+ days)
// ---------------------------------------------------------------------

export interface MobileStaleEntity {
  id: number;
  kind: string;
  canonicalName: string;
  useCount: number;
  lastUsedAt: string;
}

/** Same query as the desktop stale-entities page. */
export async function listStaleEntitiesForMobile(): Promise<{
  entities: MobileStaleEntity[];
}> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  const rows = await db
    .select()
    .from(entities)
    .where(and(lte(entities.useCount, 1), lt(entities.lastUsedAt, cutoff.toISOString())))
    .orderBy(asc(entities.kind), asc(entities.canonicalName))
    .limit(200);
  return {
    entities: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      canonicalName: r.canonicalName,
      useCount: r.useCount,
      lastUsedAt: r.lastUsedAt,
    })),
  };
}

const stalePruneSchema = z
  .object({
    id: z.number().int().positive().optional(),
    all: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.id !== undefined || v.all === true, {
    message: "Pick what to remove.",
  });
export type StalePruneInput = z.infer<typeof stalePruneSchema>;

export function parseStalePrune(body: unknown): StalePruneInput {
  return parseStrict(stalePruneSchema, body);
}

/**
 * Prune one stale entity, or every entity currently listed as
 * stale (the list is re-read server-side, so "all" can only ever
 * remove rows that still meet the stale rule). The single-id path
 * re-checks the same rule at delete time, so an id from a stale
 * screen cannot remove an entity that has been used since.
 * Deleting an entity only removes a future suggestion; existing
 * itineraries are never affected (desktop wording).
 */
export async function pruneStaleForMobile(
  input: StalePruneInput
): Promise<{ status: number; payload: unknown }> {
  let removed = 0;
  if (input.all === true) {
    const { entities: stale } = await listStaleEntitiesForMobile();
    for (const e of stale) {
      await deleteEntity(e.id);
      removed += 1;
    }
  } else {
    // Re-check staleness at delete time (pass1-booking R7): an
    // entity used again after the list loaded is kept, and the
    // reply says removed: 0 with the refreshed list.
    removed = (await deleteEntityIfStale(input.id!)) ? 1 : 0;
  }
  const list = await listStaleEntitiesForMobile();
  return { status: 200, payload: { ok: true, removed, entities: list.entities } };
}

// ---------------------------------------------------------------------
// Change password (desktop semantics; attempts kept in the shared
// server-side store in lib/auth/password-change-attempts, so the
// lockout is the same one desktop Settings uses)
// ---------------------------------------------------------------------

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(1).max(200),
    confirmPassword: z.string().min(1).max(200),
  })
  .strict();
export type PasswordInput = z.infer<typeof passwordSchema>;

export function parsePasswordChange(body: unknown): PasswordInput {
  return parseStrict(passwordSchema, body);
}

function pwError(message: string, field?: string): never {
  throw new MobileApiError(
    400,
    "validation",
    message,
    field ? { [field]: message } : undefined
  );
}

/**
 * Mirror of the desktop changePasswordAction: current password
 * required, new password 8+ and different, confirm must match,
 * 5 wrong tries locks for 15 minutes (shared store with desktop),
 * and a successful change revokes trusted devices, outstanding
 * reset links, and every other session — the session making the
 * request stays signed in. Plaintext passwords are never logged
 * or stored.
 */
export async function changePasswordForMobile(
  input: PasswordInput,
  userId: number,
  currentSessionId?: string | null
): Promise<{ status: number; payload: unknown }> {
  const lockout = getPasswordChangeLockout(userId);
  if (lockout.locked) {
    pwError(`Too many attempts. Try again in ${lockout.remainingMinutes} minutes.`);
  }
  if (input.newPassword !== input.confirmPassword) {
    pwError("New passwords do not match", "confirmPassword");
  }
  if (input.newPassword.length < 8) {
    pwError("Password must be at least 8 characters", "newPassword");
  }

  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (rows.length === 0) pwError("User not found");

  const isValid = await verifyPassword(input.currentPassword, rows[0].passwordHash);
  if (!isValid) {
    const result = recordFailedPasswordChangeAttempt(userId);
    if (result.lockedNow) {
      pwError(`Too many failed attempts. Locked for 15 minutes.`, "currentPassword");
    }
    pwError(
      `Current password is incorrect. ${result.attemptsRemaining} attempts remaining.`,
      "currentPassword"
    );
  }

  if (await verifyPassword(input.newPassword, rows[0].passwordHash)) {
    pwError("New password must be different from your current password.", "newPassword");
  }

  clearPasswordChangeAttempts(userId);
  const newHash = await hashPassword(input.newPassword);
  await db.update(users).set({ passwordHash: newHash }).where(eq(users.id, userId));
  await revokeTrustedDevices(userId);
  await revokePasswordResetTokens(userId);

  // End every other session — a copied cookie or a session on
  // another device must not survive a password change. The
  // session making this request stays signed in.
  const keepSessionId =
    currentSessionId === undefined ? await getCurrentSessionId() : currentSessionId;
  await invalidateOtherUserSessions(userId, keepSessionId);

  return { status: 200, payload: { ok: true } };
}
