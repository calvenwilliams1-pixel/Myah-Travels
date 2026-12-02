/**
 * Per-group baseHash (settings surface, 2026-11-30): sha256 over
 * the group's raw stored values as [[key, raw|null], …] sorted
 * by key. The colours hash covers both hexes, so a desktop
 * freeform change triggers a 409 on the phone; a change to an
 * unrelated group (or a dead key) does not.
 *
 * Hex colour values are lowercased before hashing (bug-hunt
 * pass2 R4): a case-only rewrite - a desktop colour-input save
 * resubmitting a phone-picked colour in lowercase - is the same
 * colour and must not flip the hash. Values that are not hex
 * colours stay byte-exact, so non-colour groups hash exactly as
 * before; already-lowercase values are unaffected.
 */

import { createHash } from "crypto";
import { groupKeys, type SettingsGroup } from "./groups";
import { normalizeHexColor } from "./normalize";

export function groupHash(
  group: SettingsGroup,
  raw: Record<string, string | null>
): string {
  const pairs = [...groupKeys(group)]
    .sort()
    .map((key) => {
      const value = raw[key] ?? null;
      return [key, value === null ? null : normalizeHexColor(value)] as [
        string,
        string | null,
      ];
    });
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}
