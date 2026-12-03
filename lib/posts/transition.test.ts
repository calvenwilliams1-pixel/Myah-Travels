import { describe, expect, it } from "vitest";
import { postTransitionAction } from "./transition";

describe("postTransitionAction (Risky fix #47)", () => {
  it("names publish from draft and from scheduled", () => {
    expect(postTransitionAction("draft", "published", false)).toBe("publish");
    expect(postTransitionAction("scheduled", "published", true)).toBe("publish");
  });

  it("names unpublish and unschedule back to draft", () => {
    expect(postTransitionAction("published", "draft", false)).toBe("unpublish");
    expect(postTransitionAction("scheduled", "draft", true)).toBe("unschedule");
  });

  it("names scheduling, including a re-schedule with a new time", () => {
    expect(postTransitionAction("draft", "scheduled", true)).toBe("schedule");
    expect(postTransitionAction("scheduled", "scheduled", true)).toBe("schedule");
  });

  it("ordinary edits are not transitions", () => {
    expect(postTransitionAction("draft", "draft", false)).toBeNull();
    expect(postTransitionAction("published", "published", false)).toBeNull();
    expect(postTransitionAction("scheduled", "scheduled", false)).toBeNull();
    expect(postTransitionAction("draft", undefined, false)).toBeNull();
    expect(postTransitionAction(undefined, "draft", false)).toBeNull();
  });
});
