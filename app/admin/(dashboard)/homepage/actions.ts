"use server";

import { requireAuth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import {
  getWelcomeState,
  saveWelcome,
  WelcomeValidationError,
} from "@/lib/welcome-server";
import type { WelcomeContent, WelcomeTemplateId } from "@/lib/welcome";

export interface WelcomeSettingsInput {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  /** The baseHash the form loaded with (stale-edit guard). */
  baseHash?: string;
}

export type WelcomeSaveResult =
  | { ok: true; baseHash: string }
  | { ok: false; fields: Partial<Record<keyof WelcomeContent, string>> }
  | {
      ok: false;
      conflict: true;
      current: {
        template: WelcomeTemplateId;
        content: WelcomeContent;
        baseHash: string;
      };
    };

/**
 * Save the welcome through the shared core (welcome editor,
 * 2026-11-30): the action checks auth itself (it used to rely on
 * the dashboard layout alone), and over-cap text comes back as
 * field errors instead of being silently truncated.
 *
 * Stale-edit guard (parity pass, 2026-12-01): when the form sends
 * the baseHash it loaded with and the stored welcome has moved on,
 * the save is refused with the current document — the same
 * "changed on another device" recovery the phone offers.
 */
export async function saveWelcomeSettings(
  input: WelcomeSettingsInput
): Promise<WelcomeSaveResult> {
  await requireAuth();
  if (input.baseHash) {
    const current = getWelcomeState();
    if (input.baseHash !== current.baseHash) {
      return {
        ok: false,
        conflict: true,
        current: {
          template: current.template,
          content: current.content,
          baseHash: current.baseHash,
        },
      };
    }
  }
  let baseHash: string;
  try {
    baseHash = saveWelcome({ template: input.template, content: input.content }).baseHash;
  } catch (err) {
    if (err instanceof WelcomeValidationError) {
      return { ok: false, fields: err.fields };
    }
    throw err;
  }
  revalidatePath("/");
  revalidatePath("/admin/homepage");
  return { ok: true, baseHash };
}
