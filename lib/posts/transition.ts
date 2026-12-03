export type PostTransition =
  | "publish"
  | "unpublish"
  | "schedule"
  | "unschedule";

/**
 * Status-transition naming for activity logging (Risky fix #47).
 * Returns the plain-words action when a save moved the post
 * between lifecycle states, or null for an ordinary edit.
 * scheduled -> scheduled with a new time counts as a re-schedule.
 */
export function postTransitionAction(
  beforeStatus: string | null | undefined,
  afterStatus: string | null | undefined,
  scheduledAtChanged: boolean
): PostTransition | null {
  if (!afterStatus) return null;
  if (beforeStatus === afterStatus) {
    return afterStatus === "scheduled" && scheduledAtChanged
      ? "schedule"
      : null;
  }
  if (afterStatus === "published") return "publish";
  if (beforeStatus === "published" && afterStatus === "draft") {
    return "unpublish";
  }
  if (afterStatus === "scheduled") return "schedule";
  if (beforeStatus === "scheduled" && afterStatus === "draft") {
    return "unschedule";
  }
  return null;
}
