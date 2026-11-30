"use server";

import { requireAuth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { saveWelcome, WelcomeValidationError } from "@/lib/welcome-server";
import type { WelcomeContent, WelcomeTemplateId } from "@/lib/welcome";

export interface WelcomeSettingsInput {
  template: WelcomeTemplateId;
  content: WelcomeContent;
}

export type WelcomeSaveResult =
  | { ok: true }
  | { ok: false; fields: Partial<Record<keyof WelcomeContent, string>> };

/**
 * Save the welcome through the shared core (welcome editor,
 * 2026-11-30): the action checks auth itself (it used to rely on
 * the dashboard layout alone), and over-cap text comes back as
 * field errors instead of being silently truncated.
 */
export async function saveWelcomeSettings(
  input: WelcomeSettingsInput
): Promise<WelcomeSaveResult> {
  await requireAuth();
  try {
    saveWelcome({ template: input.template, content: input.content });
  } catch (err) {
    if (err instanceof WelcomeValidationError) {
      return { ok: false, fields: err.fields };
    }
    throw err;
  }
  revalidatePath("/");
  revalidatePath("/admin/homepage");
  return { ok: true };
}
