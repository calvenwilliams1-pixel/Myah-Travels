/**
 * Per-group baseHash (settings surface, 2026-11-30): sha256 over
 * the group's raw stored values as [[key, raw|null], …] sorted
 * by key. The colours hash covers both hexes, so a desktop
 * freeform change triggers a 409 on the phone; a change to an
 * unrelated group (or a dead key) does not.
 */

import { createHash } from "crypto";
import { groupKeys, type SettingsGroup } from "./groups";

export function groupHash(
  group: SettingsGroup,
  raw: Record<string, string | null>
): string {
  const pairs = [...groupKeys(group)]
    .sort()
    .map((key) => [key, raw[key] ?? null] as [string, string | null]);
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}
