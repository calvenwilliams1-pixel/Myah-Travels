"use server";

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import {
  createPortal,
  createPromoPortal,
  updatePortal,
  archivePortal,
  softDeletePortal,
  restorePortal,
  addPortalMember,
  removePortalMember,
  getPortalMembers,
  sendMagicLinkEmails,
  sendMagicLinksToMembers,
  sendMagicLinkToMember,
  banMember,
  unbanMember,
  type SendLinksSummary,
} from "@/lib/portal";
import { logActivity } from "@/lib/logging";

/** One plain-words sentence (or two) describing a batch send. */
function describeSendSummary(
  summary: SendLinksSummary,
  members: { id: number; name: string | null; email: string }[]
): string {
  const nameOf = (id: number) => {
    const m = members.find((x) => x.id === id);
    return m?.name?.trim() || m?.email || "a member";
  };
  const parts: string[] = [];
  if (summary.sent.length > 0) {
    parts.push(`Sent a new link to ${summary.sent.map(nameOf).join(", ")}.`);
  }
  for (const c of summary.cooldown) {
    parts.push(
      `Skipped ${nameOf(c.memberId)}. A link went out ${c.secondsAgo} seconds ago. Check the inbox first.`
    );
  }
  for (const id of summary.suppressed) {
    parts.push(`Didn't send to ${nameOf(id)}. That email is on the do-not-send list.`);
  }
  for (const id of summary.failed) {
    parts.push(`Couldn't send to ${nameOf(id)}. Please try again.`);
  }
  return parts.join(" ") || "No links were sent.";
}

function sendResultRedirect(
  portalId: number,
  summary: SendLinksSummary,
  members: { id: number; name: string | null; email: string }[]
): never {
  const message = describeSendSummary(summary, members);
  // Mixed outcomes get the amber "notice" banner, not green: a
  // green banner with a "skipped" sentence trains the admin to
  // stop reading after the first half.
  const partial =
    summary.cooldown.length + summary.suppressed.length + summary.failed.length > 0;
  const key = summary.sent.length === 0 ? "error" : partial ? "notice" : "success";
  redirect(`/admin/portals/${portalId}?${key}=${encodeURIComponent(message)}`);
}

export async function createPortalAction(formData: FormData) {
  const user = await requireAuth();

  const name = String(formData.get("name") || "");
  const departureDate = String(formData.get("departureDate") || "");
  const returnDate = String(formData.get("returnDate") || "");

  if (!name) throw new Error("Portal name is required");

  const portal = await createPortal({
    name,
    departureDate: departureDate || undefined,
    returnDate: returnDate || undefined,
  });

  await logActivity({
    userId: Number(user.id),
    actionType: "create",
    entityType: "portal",
    entityId: portal[0]?.id,
    details: `Created portal: ${name}`,
  });

  redirect(`/admin/portals/${portal[0]?.id}`);
}

export async function createPromoPortalAction() {
  const user = await requireAuth();

  const portal = await createPromoPortal();

  await logActivity({
    userId: Number(user.id),
    actionType: "create",
    entityType: "portal",
    entityId: portal[0]?.id,
    details: "Created the promo portal",
  });

  redirect(`/admin/portals/${portal[0]?.id}`);
}

export async function addMemberAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));
  const email = String(formData.get("email") || "");
  const name = String(formData.get("name") || "").trim();

  if (!portalId || !email) throw new Error("Email required");

  const added = await addPortalMember(portalId, email, name || undefined);

  // The client gets their access link as soon as they're added —
  // unless the admin unticked "Send invite now" to build the
  // portal first and send when it's ready. Best-effort: a queue
  // problem must not fail the member add itself.
  const sendInvite = formData.get("sendInvite") !== null;
  const newMember = added[0];
  if (sendInvite && newMember?.id) {
    try {
      await sendMagicLinkToMember(portalId, newMember.id);
    } catch (err) {
      console.error("Failed to queue magic link for new member:", err);
    }
  }

  await logActivity({
    userId: Number(user.id),
    actionType: "create",
    entityType: "portal_member",
    entityId: portalId,
    details: `Added member: ${email}${sendInvite ? "" : " (invite not sent yet)"}`,
  });

  if (!sendInvite) {
    redirect(
      `/admin/portals/${portalId}?success=${encodeURIComponent(
        `Added ${email}. No invite sent yet. Send it when the portal is ready.`
      )}`
    );
  }

  redirect(`/admin/portals/${portalId}`);
}

export async function removeMemberAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));
  const memberId = Number(formData.get("memberId"));

  await removePortalMember(memberId);

  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "portal_member",
    entityId: memberId,
    details: "Removed member",
  });

  redirect(`/admin/portals/${portalId}`);
}

export async function sendMagicLinksAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));

  const members = await getPortalMembers(portalId);
  const summary = await sendMagicLinkEmails(portalId);

  await logActivity({
    userId: Number(user.id),
    actionType: "email_sent",
    entityType: "portal",
    entityId: portalId,
    details: `Sent magic links to all members (${summary.sent.length} sent, ${summary.cooldown.length} skipped by cooldown, ${summary.failed.length} failed)`,
  });

  sendResultRedirect(portalId, summary, members);
}

export async function sendSelectedMagicLinksAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));
  const memberIds = formData
    .getAll("memberIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);

  if (!portalId || memberIds.length === 0) {
    redirect(
      `/admin/portals/${portalId}?error=${encodeURIComponent("Tick at least one member first.")}`
    );
  }

  const members = await getPortalMembers(portalId);
  const summary = await sendMagicLinksToMembers(portalId, memberIds);

  await logActivity({
    userId: Number(user.id),
    actionType: "email_sent",
    entityType: "portal",
    entityId: portalId,
    details: `Sent magic links to selected members (${summary.sent.length} sent, ${summary.cooldown.length} skipped by cooldown, ${summary.failed.length} failed)`,
  });

  sendResultRedirect(portalId, summary, members);
}

export async function banMemberAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));
  const memberId = Number(formData.get("memberId"));
  const reason = String(formData.get("reason") || "").trim();

  if (!portalId || !memberId) throw new Error("Portal and member ID required");

  await banMember(memberId, reason || undefined);

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "portal_member",
    entityId: memberId,
    details: `Banned member${reason ? `: ${reason}` : ""}`,
  });

  redirect(`/admin/portals/${portalId}`);
}

export async function unbanMemberAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));
  const memberId = Number(formData.get("memberId"));

  if (!portalId || !memberId) throw new Error("Portal and member ID required");

  await unbanMember(memberId);

  // Their old link was revoked when they were banned — send a fresh one.
  try {
    await sendMagicLinkToMember(portalId, memberId);
  } catch (err) {
    console.error("Failed to queue magic link for unbanned member:", err);
  }

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "portal_member",
    entityId: memberId,
    details: "Unbanned member",
  });

  redirect(`/admin/portals/${portalId}`);
}

export async function updatePortalAction(formData: FormData) {
  const user = await requireAuth();

  const portalId = Number(formData.get("portalId"));
  if (!portalId) throw new Error("Portal ID required");

  const name = String(formData.get("name") || "").trim();
  if (!name) throw new Error("Portal name is required");

  const departureDate = String(formData.get("departureDate") || "");
  const returnDate = String(formData.get("returnDate") || "");
  const heroTitle = String(formData.get("heroTitle") || "");
  const heroSubtitle = String(formData.get("heroSubtitle") || "");
  const heroImage = String(formData.get("heroImage") || "");
  const heroPreset = String(formData.get("heroPreset") || "minimal");
  const keepUntil = String(formData.get("keepUntil") || "");

  await updatePortal(portalId, {
    name,
    departureDate: departureDate || undefined,
    returnDate: returnDate || undefined,
    keepUntil: keepUntil || undefined,
    heroTitle: heroTitle || undefined,
    heroSubtitle: heroSubtitle || undefined,
    heroImage: heroImage || undefined,
    heroPreset,
  });

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "portal",
    entityId: portalId,
    details: `Updated portal info: ${name}`,
  });

  redirect(`/admin/portals/${portalId}/edit`);
}

export async function archivePortalAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));

  await archivePortal(portalId);

  await logActivity({
    userId: Number(user.id),
    actionType: "update",
    entityType: "portal",
    entityId: portalId,
    details: "Archived portal",
  });

  redirect("/admin/portals");
}

export async function deletePortalAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));

  await softDeletePortal(portalId);

  await logActivity({
    userId: Number(user.id),
    actionType: "delete",
    entityType: "portal",
    entityId: portalId,
    details: "Soft deleted portal",
  });

  redirect("/admin/portals");
}


export async function restorePortalAction(formData: FormData) {
  const user = await requireAuth();
  const portalId = Number(formData.get("portalId"));

  await restorePortal(portalId);

  await logActivity({
    userId: Number(user.id),
    actionType: "restore",
    entityType: "portal",
    entityId: portalId,
    details: "Restored portal",
  });

  redirect("/admin/portals?show=deleted");
}
