import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { clients, people, personTripHistory, portals } from "@/drizzle/schema";
import { addPortalMember, createPortal } from "@/lib/portal";
import { getPersonByEmail, updatePerson } from "@/lib/clients/people";
import { logActivity } from "@/lib/logging";

/**
 * Start a trip from an inquiry (parity pass, 2026-12-01): the one
 * conversion both surfaces share. Creates the portal, adds the
 * inquirer as a member (which upserts their Person record), links
 * the person back to the inquiry, and marks the inquiry booked.
 *
 * Idempotent by shape: if the inquiry already converted, the
 * existing trip comes back instead of a duplicate portal.
 *
 * Dates are NOT invented — inquiries carry month/year text, which
 * can't honestly become departure dates. Myah sets real dates on
 * the trip itself.
 */

export class StartTripError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface StartTripResult {
  portalId: number;
  slug: string;
  /** True when the inquiry had already converted. */
  alreadyStarted: boolean;
}

export async function startTripFromInquiry(
  inquiryId: number,
  userId: number
): Promise<StartTripResult> {
  const [inquiry] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, inquiryId), isNull(clients.deletedAt)))
    .limit(1);
  if (!inquiry) {
    throw new StartTripError(404, "That inquiry is gone.");
  }

  // Already converted? The person linked to this inquiry knows
  // their trips — hand back the latest instead of duplicating.
  const [linkedPerson] = await db
    .select({ id: people.id })
    .from(people)
    .where(eq(people.inquiryId, inquiryId))
    .limit(1);
  if (linkedPerson) {
    const [trip] = await db
      .select({ portalId: personTripHistory.portalId })
      .from(personTripHistory)
      .where(eq(personTripHistory.personId, linkedPerson.id))
      .orderBy(desc(personTripHistory.id))
      .limit(1);
    if (trip?.portalId) {
      const [portal] = await db
        .select({ id: portals.id, slug: portals.slug })
        .from(portals)
        .where(eq(portals.id, trip.portalId))
        .limit(1);
      if (portal) {
        return { portalId: portal.id, slug: portal.slug, alreadyStarted: true };
      }
    }
  }

  const email = inquiry.email?.trim() ?? "";
  if (!email) {
    throw new StartTripError(
      422,
      "This inquiry has no email address, so there's nobody to invite. Add one first."
    );
  }

  const destination = inquiry.destination?.trim() ?? "";
  const name = destination
    ? `${destination} trip`
    : `Trip for ${inquiry.fullName}`;

  const [portal] = await createPortal({ name });
  await addPortalMember(portal.id, email, inquiry.fullName);

  const person = await getPersonByEmail(email);
  if (person && person.inquiryId !== inquiryId) {
    await updatePerson(person.id, { inquiryId });
  }

  await db
    .update(clients)
    .set({ status: "booked", updatedAt: new Date().toISOString() })
    .where(eq(clients.id, inquiryId));

  await logActivity({
    userId,
    actionType: "create",
    entityType: "portal",
    entityId: portal.id,
    details: JSON.stringify({ via: "inquiry", inquiryId, portalName: name }),
  });

  return { portalId: portal.id, slug: portal.slug, alreadyStarted: false };
}
