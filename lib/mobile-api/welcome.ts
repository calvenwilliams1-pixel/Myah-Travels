import { z } from "zod";
import { MobileApiError } from "./index";
import {
  normalizeWelcomeContent,
  validateWelcomeContent,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";
import {
  getWelcomeState,
  welcomeBaseHash,
  writeWelcomeSettings,
  type WelcomeState,
} from "@/lib/welcome-server";

/**
 * Phone welcome editor composites (welcome editor, 2026-11-30).
 * Whole-document GET/PUT over the two welcome settings keys, with
 * a baseHash stale-edit guard (no version column exists — the hash
 * of the normalized document is the version).
 */

type Tx = Parameters<Parameters<typeof import("@/lib/db").db.transaction>[0]>[0];

export interface MobileWelcome {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  baseHash: string;
  updatedAt: string | null;
}

function toMobile(state: WelcomeState): MobileWelcome {
  return {
    template: state.template,
    content: state.content,
    baseHash: state.baseHash,
    updatedAt: state.updatedAt,
  };
}

export function getWelcomeForMobile(): MobileWelcome {
  return toMobile(getWelcomeState());
}

export const welcomePutSchema = z
  .object({
    baseHash: z.string().min(1),
    template: z.enum(["banner", "overlay", "split"]),
    content: z
      .object({
        photo: z.string(),
        // Optional so a client cached from before the focal preset
        // still saves; normalize defaults it to "center".
        photoFocal: z.enum(["top", "center", "bottom"]).optional(),
        heading: z.string(),
        text: z.string(),
        buttonLabel: z.string(),
        buttonHref: z.string(),
      })
      .strict(),
  })
  .strict();

export type WelcomePutInput = z.infer<typeof welcomePutSchema>;

export function parseWelcomePut(body: unknown): WelcomePutInput {
  const parsed = welcomePutSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[issue.path.length - 1];
      if (typeof key === "string" && !fields[key]) {
        fields[key] = "That doesn't look right.";
      }
    }
    throw new MobileApiError(
      422,
      "validation",
      "Some of the welcome needs a fix.",
      fields
    );
  }
  return parsed.data;
}

/**
 * The PUT, inside withIdempotency's transaction: stale baseHash →
 * 409 with the current document (not stored by withIdempotency —
 * only 2xx is), validation → 422, else write both keys.
 *
 * The photo allowlist is checked by the route BEFORE this runs
 * (it needs async reads); the baseHash check here still guards
 * the write itself against a concurrent change.
 */
export function putWelcomeComposite(
  tx: Tx,
  input: WelcomePutInput
): { status: number; payload: unknown } {
  const current = getWelcomeState(tx);
  if (input.baseHash !== current.baseHash) {
    return {
      status: 409,
      payload: {
        error: {
          code: "stale_edit",
          message: "This was changed on another device.",
        },
        current: toMobile(current),
      },
    };
  }
  const content = normalizeWelcomeContent({
    ...input.content,
    photoFocal: input.content.photoFocal ?? "center",
  });
  const fields = validateWelcomeContent(content);
  if (Object.keys(fields).length > 0) {
    throw new MobileApiError(
      422,
      "validation",
      "Some of the welcome needs a fix.",
      fields as Record<string, string>
    );
  }
  const updatedAt = writeWelcomeSettings(tx, input.template, content);
  return {
    status: 200,
    payload: {
      baseHash: welcomeBaseHash(input.template, content),
      updatedAt,
    },
  };
}
