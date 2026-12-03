import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { portals } from "@/drizzle/schema";
import { MobileApiError } from "./index";
import { addPortalMember, createPortal, softDeletePortal } from "@/lib/portal";
import { createItinerary, createSection, softDeleteItinerary } from "@/lib/itineraries";
import { attachItineraryWallRowsIfAbsent } from "@/lib/portal-items/itinerary-views";
import { sendToMember } from "./people";
import type { ActivityActor } from "@/lib/logging";

/**
 * New trip from the phone (mobile full pass slice 3): portal +
 * itinerary + first section in one composite, so the day screen
 * works immediately. Promo portals are never creatable here.
 *
 * The itinerary is auto-attached to the client wall (bugfix
 * slice D) — full card + At a Glance + Day by Day, exactly like
 * desktop Attach — so a phone-created trip is client-visible
 * with no extra step.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

export const createTripSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Give the trip a name.")
      .max(120, "Keep the name under 120 characters."),
    departureDate: z.string().regex(DATE_RE, "Pick the start date.").optional(),
    returnDate: z.string().regex(DATE_RE, "Pick the end date.").optional(),
    travellerName: z.string().trim().max(120).optional(),
    travellerEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email("That email doesn't look right.")
      .max(200)
      .optional(),
    sendInvite: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.departureDate && !isRealDate(v.departureDate)) {
      ctx.addIssue({ code: "custom", path: ["departureDate"], message: "That date doesn't exist." });
    }
    if (v.returnDate && !isRealDate(v.returnDate)) {
      ctx.addIssue({ code: "custom", path: ["returnDate"], message: "That date doesn't exist." });
    }
    if (v.departureDate && v.returnDate && v.returnDate < v.departureDate) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: "The end date has to be after the start date.",
      });
    }
    if (v.travellerEmail && !v.travellerName) {
      // Name is optional; nothing to flag.
    }
  });

export type CreateTripInput = z.infer<typeof createTripSchema>;

export function parseCreateTrip(body: unknown): CreateTripInput {
  const parsed = createTripSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "body");
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new MobileApiError(
      422,
      "validation_failed",
      Object.values(fields)[0] ?? "Please check what you entered.",
      fields
    );
  }
  return parsed.data;
}

export async function createTripComposite(
  input: CreateTripInput,
  actor?: ActivityActor
): Promise<{ status: number; payload: unknown }> {
  if (!input.confirmDuplicate) {
    const sameName = await db
      .select({ id: portals.id })
      .from(portals)
      .where(and(eq(portals.name, input.name), isNull(portals.deletedAt)))
      .limit(1);
    if (sameName.length > 0) {
      throw new MobileApiError(
        409,
        "duplicate_name",
        `There's already a trip called "${input.name}". Create another one with the same name?`
      );
    }
  }

  const [portal] = await createPortal({
    name: input.name,
    departureDate: input.departureDate,
    returnDate: input.returnDate,
  });
  let itineraryId: number | null = null;
  try {
    const [itinerary] = await createItinerary(portal.id, input.name, undefined, actor);
    itineraryId = itinerary.id;
    await createSection(itinerary.id, {
      title: input.name,
      startDate: input.departureDate,
      endDate: input.returnDate,
    });

    let memberId: number | null = null;
    let invite: { status: string; retryAfterSeconds?: number } | null = null;
    if (input.travellerEmail) {
      const [member] = await addPortalMember(
        portal.id,
        input.travellerEmail,
        input.travellerName
      );
      memberId = member.id;
      if (input.sendInvite) {
        invite = await sendToMember(portal.id, member.id);
      }
    }

    // Auto-attach (bugfix slice D): the trip goes on the client
    // wall right away — full card + At a Glance + Day by Day,
    // exactly like desktop Attach. No extra step for Myah.
    attachItineraryWallRowsIfAbsent(portal.id, itinerary.id);

    return {
      status: 201,
      payload: {
        portal: { id: portal.id, name: portal.name, slug: portal.slug },
        itineraryId,
        memberId,
        invite,
      },
    };
  } catch (err) {
    // Roll back the half-created trip so a retry starts clean.
    if (itineraryId !== null) await softDeleteItinerary(itineraryId).catch(() => {});
    await softDeletePortal(portal.id).catch(() => {});
    throw err;
  }
}
