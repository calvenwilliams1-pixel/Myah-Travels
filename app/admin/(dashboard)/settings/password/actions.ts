"use server";

import { db } from "@/lib/db";
import { users } from "@/drizzle/schema";
import { eq } from "drizzle-orm";
import {
  getCurrentSessionId,
  getCurrentUser,
  hashPassword,
  invalidateOtherUserSessions,
  revokeTrustedDevices,
  verifyPassword,
} from "@/lib/auth";
import { revokePasswordResetTokens } from "@/lib/auth/password-reset";
import {
  clearPasswordChangeAttempts,
  getPasswordChangeLockout,
  PW_CHANGE_LOCKOUT_MS,
  recordFailedPasswordChangeAttempt,
} from "@/lib/auth/password-change-attempts";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";

const LOCKOUT_MINUTES = PW_CHANGE_LOCKOUT_MS / 60000;

// The attempt counter used to live in a client cookie
// (pw_change_attempts) — deletable, so the lockout was optional
// (bug-hunt pass1-r1 R9). It now lives in the shared server-side
// store that /m uses too. Clear any leftover cookie on sight.
async function clearLegacyAttemptsCookie() {
  try {
    const cookieStore = await cookies();
    if (cookieStore.get("pw_change_attempts")) {
      cookieStore.delete("pw_change_attempts");
    }
  } catch {
    // Outside a request — nothing to clear.
  }
}

export async function changePasswordAction(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/admin/login");
  }

  await clearLegacyAttemptsCookie();

  const userId = user.id;

  // Check if locked out (shared server-side store — same one /m uses)
  const lockout = getPasswordChangeLockout(userId);
  if (lockout.locked) {
    return {
      error: `Too many attempts. Try again in ${lockout.remainingMinutes} minutes.`,
    };
  }

  const currentPassword = formData.get("current_password") as string;
  const newPassword = formData.get("new_password") as string;
  const confirmPassword = formData.get("confirm_password") as string;

  if (!currentPassword || !newPassword || !confirmPassword) {
    return { error: "All fields are required" };
  }

  if (newPassword !== confirmPassword) {
    return { error: "New passwords do not match" };
  }

  if (newPassword.length < 8) {
    return { error: "Password must be at least 8 characters" };
  }

  const currentUser = await db.select().from(users).where(eq(users.id, userId)).limit(1);

  if (currentUser.length === 0) {
    return { error: "User not found" };
  }

  const isValid = await verifyPassword(currentPassword, currentUser[0].passwordHash);

  if (!isValid) {
    const result = recordFailedPasswordChangeAttempt(userId);
    if (result.lockedNow) {
      return { error: `Too many failed attempts. Locked for ${LOCKOUT_MINUTES} minutes.` };
    }
    return {
      error: `Current password is incorrect. ${result.attemptsRemaining} attempts remaining.`,
    };
  }

  if (await verifyPassword(newPassword, currentUser[0].passwordHash)) {
    return { error: "New password must be different from your current password." };
  }

  // Reset attempts on success
  clearPasswordChangeAttempts(userId);

  const newHash = await hashPassword(newPassword);

  await db.update(users)
    .set({ passwordHash: newHash })
    .where(eq(users.id, userId));

  // A password change revokes every trusted device — they'll be asked
  // for a TOTP code at next login and can re-trust.
  await revokeTrustedDevices(userId);

  // Any outstanding forgot-password links die with the old password.
  await revokePasswordResetTokens(userId);

  // End every other session — a copied cookie or a session on
  // another device must not survive a password change. The
  // session making this request stays signed in.
  await invalidateOtherUserSessions(userId, await getCurrentSessionId());

  return { success: true };
}
