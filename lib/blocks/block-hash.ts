// Deterministic block-data hashing (blocks-editable plan,
// 2026-11-30). The phone sends baseHash with every blockPatch —
// the hash of the block's data as last known on the server — and
// the server rejects the patch (409 stale_block_edit) when the
// stored block no longer matches. Client and server MUST compute
// identical hashes, so this module is pure and dependency-free.
//
// Canonical form: JSON with object keys sorted at every level,
// arrays in order, undefined object values dropped (JSON semantics).
// Hash: FNV-1a 32-bit over the UTF-8 bytes, hex-encoded. This is a
// change-detection token, not a security primitive.

export function canonicalBlockJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        const val = (v as Record<string, unknown>)[key];
        if (val === undefined) continue;
        out[key] = walk(val);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export function hashBlockData(data: unknown): string {
  const text = canonicalBlockJson(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    // FNV prime multiply, kept in 32-bit space.
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
