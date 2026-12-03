/**
 * Minimal MS-CFB (Compound File Binary / OLE) directory reader.
 *
 * Risky fix #55 (pass4-uploads R5): file-type reports "cfb" for every
 * Compound File Binary it cannot further classify — genuine legacy
 * Word/Excel files, but also MSI installers, Outlook .msg files, and
 * even a bare OLE header padded with zeros. saveFile used to accept
 * any of them under a .doc/.xls name. This module walks the real CFB
 * directory (header -> FAT -> directory sector chain -> 128-byte
 * entries) and reports which Office streams the container actually
 * holds, so saveFile can accept only genuine legacy Word/Excel and
 * require the stream to agree with the claimed extension.
 *
 * Directory entries only: a stream name appearing as loose bytes in
 * the file body does not count. Any structural inconsistency returns
 * null (not a readable CFB) rather than guessing. Admin-upload-only
 * surface — the bar is correct discrimination of real files, with
 * chain-length caps so a crafted header cannot loop forever.
 */

const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER_SIZE = 512;
const DIR_ENTRY_SIZE = 128;

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;

// Defensive caps: real legacy Office files have a handful of FAT and
// directory sectors. These bounds are far above any real file while
// keeping a crafted chain from spinning.
const MAX_FAT_SECTORS = 4096;
const MAX_DIR_SECTORS = 8192;
const MAX_DIFAT_SECTORS = 1024;

export interface CfbOfficeKinds {
  /** Container holds a "WordDocument" stream (legacy Word .doc). */
  word: boolean;
  /** Container holds a "Workbook" or legacy "Book" stream (.xls). */
  excel: boolean;
}

/**
 * Read the stream names from a CFB container's directory.
 * Returns null when the buffer is not a structurally readable CFB.
 */
export function cfbStreamNames(buffer: Buffer): string[] | null {
  if (buffer.length < HEADER_SIZE) return null;
  for (let i = 0; i < CFB_SIGNATURE.length; i++) {
    if (buffer[i] !== CFB_SIGNATURE[i]) return null;
  }

  const sectorShift = buffer.readUInt16LE(30);
  if (sectorShift !== 9 && sectorShift !== 12) return null;
  const sectorSize = 1 << sectorShift;

  const numFatSectors = buffer.readUInt32LE(44);
  const firstDirSector = buffer.readUInt32LE(48);
  const firstDifatSector = buffer.readUInt32LE(68);
  const numDifatSectors = buffer.readUInt32LE(72);
  if (numFatSectors > MAX_FAT_SECTORS) return null;
  if (numDifatSectors > MAX_DIFAT_SECTORS) return null;

  const sectorOffset = (sectorId: number): number =>
    HEADER_SIZE + sectorId * sectorSize;
  const sectorInRange = (sectorId: number): boolean =>
    sectorId !== FREESECT &&
    sectorId !== ENDOFCHAIN &&
    sectorId !== FATSECT &&
    sectorId !== DIFSECT &&
    sectorOffset(sectorId) + sectorSize <= buffer.length;

  // Collect FAT sector ids: the 109 in the header, then any DIFAT chain.
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = buffer.readUInt32LE(76 + i * 4);
    if (id !== FREESECT) fatSectorIds.push(id);
  }
  let difatId = firstDifatSector;
  let difatSeen = 0;
  while (difatId !== ENDOFCHAIN && difatId !== FREESECT) {
    if (difatSeen >= numDifatSectors || difatSeen >= MAX_DIFAT_SECTORS) {
      return null;
    }
    if (!sectorInRange(difatId)) return null;
    const base = sectorOffset(difatId);
    const entriesPerSector = sectorSize / 4 - 1;
    for (let i = 0; i < entriesPerSector; i++) {
      const id = buffer.readUInt32LE(base + i * 4);
      if (id !== FREESECT) fatSectorIds.push(id);
    }
    difatId = buffer.readUInt32LE(base + entriesPerSector * 4);
    difatSeen++;
  }
  if (fatSectorIds.length === 0 || fatSectorIds.length > MAX_FAT_SECTORS) {
    return null;
  }

  // Build the FAT.
  const fat: number[] = [];
  for (const fatId of fatSectorIds) {
    if (!sectorInRange(fatId)) return null;
    const base = sectorOffset(fatId);
    for (let i = 0; i < sectorSize / 4; i++) {
      fat.push(buffer.readUInt32LE(base + i * 4));
    }
  }

  // Walk the directory chain, collecting stream (object type 2) names.
  const names: string[] = [];
  let dirId = firstDirSector;
  let dirSeen = 0;
  while (dirId !== ENDOFCHAIN) {
    if (dirSeen >= MAX_DIR_SECTORS) return null;
    if (!sectorInRange(dirId)) return null;
    const base = sectorOffset(dirId);
    const entriesPerSector = sectorSize / DIR_ENTRY_SIZE;
    for (let e = 0; e < entriesPerSector; e++) {
      const entry = base + e * DIR_ENTRY_SIZE;
      const objectType = buffer[entry + 66];
      if (objectType !== 2) continue; // streams only (skip root/storages/empty)
      const nameLength = buffer.readUInt16LE(entry + 64); // bytes, incl. null
      if (nameLength < 2 || nameLength > 64 || nameLength % 2 !== 0) continue;
      const name = buffer.toString(
        "utf16le",
        entry,
        entry + nameLength - 2
      );
      if (name.length > 0) names.push(name);
    }
    if (dirId >= fat.length) return null;
    dirId = fat[dirId];
    dirSeen++;
  }

  return names;
}

/**
 * Which legacy Office kinds a CFB container holds, by directory stream
 * name (CFB names compare case-insensitively). Null when the buffer is
 * not a readable CFB at all.
 */
export function cfbOfficeKinds(buffer: Buffer): CfbOfficeKinds | null {
  const names = cfbStreamNames(buffer);
  if (names === null) return null;
  const upper = new Set(names.map((n) => n.toUpperCase()));
  return {
    word: upper.has("WORDDOCUMENT"),
    excel: upper.has("WORKBOOK") || upper.has("BOOK"),
  };
}
