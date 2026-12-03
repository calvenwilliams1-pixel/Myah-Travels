import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cfbOfficeKinds, cfbStreamNames } from "@/lib/media/cfb";

// Point uploads at a temp dir before any module reads UPLOADS_DIR.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-cfb-"));
process.env.UPLOADS_DIR = tmpRoot;

let mediaLib: typeof import("@/lib/media");

beforeAll(async () => {
  mediaLib = await import("@/lib/media");
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// Minimal File stand-in (jsdom File.arrayBuffer is cross-realm; see
// invariant.test.ts). saveFile only reads name/size/arrayBuffer().
function fileOf(buf: Buffer, name: string): File {
  return {
    name,
    size: buf.length,
    type: "application/octet-stream",
    arrayBuffer: async () =>
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  } as unknown as File;
}

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;

/**
 * Build a structurally valid minimal CFB (512-byte sectors):
 * header + FAT sector (sector 0) + directory sector (sector 1) +
 * one data sector (sector 2). Directory holds a Root Entry plus one
 * stream entry per name in `streams`. `bodyText`, when given, is
 * written as UTF-16LE into the data sector (NOT the directory) to
 * prove loose body bytes never count as a stream.
 */
function makeCfb(streams: string[], bodyText?: string): Buffer {
  const sectorSize = 512;
  const header = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24); // minor version
  header.writeUInt16LE(0x0003, 26); // dll version 3
  header.writeUInt16LE(0xfffe, 28); // byte order
  header.writeUInt16LE(9, 30); // sector shift -> 512
  header.writeUInt16LE(6, 32); // mini sector shift -> 64
  header.writeUInt32LE(1, 44); // one FAT sector
  header.writeUInt32LE(1, 48); // first directory sector = 1
  header.writeUInt32LE(4096, 56); // mini stream cutoff
  header.writeUInt32LE(ENDOFCHAIN, 60); // no mini FAT
  header.writeUInt32LE(ENDOFCHAIN, 68); // no DIFAT chain
  header.writeUInt32LE(0, 76); // DIFAT[0] = FAT at sector 0
  for (let i = 1; i < 109; i++) header.writeUInt32LE(FREESECT, 76 + i * 4);

  const fat = Buffer.alloc(sectorSize);
  for (let i = 0; i < sectorSize / 4; i++) fat.writeUInt32LE(FREESECT, i * 4);
  fat.writeUInt32LE(FATSECT, 0);
  fat.writeUInt32LE(ENDOFCHAIN, 4); // directory chain: sector 1 only
  fat.writeUInt32LE(ENDOFCHAIN, 8); // data sector 2

  const dir = Buffer.alloc(sectorSize);
  const writeEntry = (index: number, name: string, objectType: number) => {
    const entry = index * 128;
    Buffer.from(name, "utf16le").copy(dir, entry);
    dir.writeUInt16LE((name.length + 1) * 2, entry + 64); // incl. null
    dir[entry + 66] = objectType;
    dir.writeUInt32LE(FREESECT, entry + 68); // left sibling: none
    dir.writeUInt32LE(FREESECT, entry + 72); // right sibling: none
    dir.writeUInt32LE(FREESECT, entry + 76); // child: none
    dir.writeUInt32LE(2, entry + 116); // starting sector (data)
    dir.writeUInt32LE(0, entry + 120); // stream size
  };
  writeEntry(0, "Root Entry", 5);
  streams.forEach((name, i) => writeEntry(i + 1, name, 2));

  const data = Buffer.alloc(sectorSize);
  if (bodyText) Buffer.from(bodyText, "utf16le").copy(data, 0);

  return Buffer.concat([header, fat, dir, data]);
}

const BARE_CFB = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(4600),
]);

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);

/**
 * Risky fix #55 (pass4-uploads R5): file-type reports "cfb" for any
 * Compound File Binary — MSI installers, .msg files, a bare OLE
 * header padded with zeros — and saveFile accepted all of them under
 * a .doc/.xls name. The CFB directory is now walked for real: only a
 * WordDocument stream (Word) or Workbook/Book stream (Excel) passes,
 * and the stream must agree with the claimed extension.
 */
describe("CFB directory reader", () => {
  it("finds a WordDocument stream", () => {
    expect(cfbStreamNames(makeCfb(["WordDocument"]))).toEqual([
      "WordDocument",
    ]);
    expect(cfbOfficeKinds(makeCfb(["WordDocument"]))).toEqual({
      word: true,
      excel: false,
    });
  });

  it("finds Workbook and legacy Book streams as Excel", () => {
    expect(cfbOfficeKinds(makeCfb(["Workbook"]))).toEqual({
      word: false,
      excel: true,
    });
    expect(cfbOfficeKinds(makeCfb(["Book"]))).toEqual({
      word: false,
      excel: true,
    });
  });

  it("matches stream names case-insensitively", () => {
    expect(cfbOfficeKinds(makeCfb(["worddocument"]))).toEqual({
      word: true,
      excel: false,
    });
  });

  it("reports neither kind for a non-Office container", () => {
    expect(cfbOfficeKinds(makeCfb(["PowerPoint Document"]))).toEqual({
      word: false,
      excel: false,
    });
    expect(cfbOfficeKinds(makeCfb([]))).toEqual({
      word: false,
      excel: false,
    });
  });

  it("rejects a bare OLE header padded with zeros as unreadable", () => {
    expect(cfbStreamNames(BARE_CFB)).toBeNull();
    expect(cfbOfficeKinds(BARE_CFB)).toBeNull();
  });

  it("rejects truncated and non-CFB buffers", () => {
    expect(cfbOfficeKinds(BARE_CFB.subarray(0, 100))).toBeNull();
    expect(cfbOfficeKinds(MINIMAL_PDF)).toBeNull();
  });

  it("does not count a stream name that only appears in the file body", () => {
    const kinds = cfbOfficeKinds(makeCfb([], "WordDocument"));
    expect(kinds).toEqual({ word: false, excel: false });
  });
});

describe("saveFile CFB discrimination", () => {
  const NOT_OFFICE =
    "That file doesn't look like a Word or Excel file. Please try a different one.";

  it("exposes the friendly message in the pass-through set", () => {
    expect(mediaLib.SAVE_FILE_NOT_OFFICE).toBe(NOT_OFFICE);
    expect(mediaLib.SAVE_FILE_FRIENDLY_ERRORS.has(NOT_OFFICE)).toBe(true);
  });

  it("rejects a bare OLE header named .doc and writes no file", async () => {
    const result = await mediaLib.saveFile(fileOf(BARE_CFB, "bare.doc"), "cfb55");
    expect(result.success).toBe(false);
    expect(result.error).toBe(NOT_OFFICE);
    const folder = path.join(tmpRoot, "cfb55");
    const written = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
    expect(written).toEqual([]);
  });

  it("accepts a WordDocument container named .doc", async () => {
    const result = await mediaLib.saveFile(
      fileOf(makeCfb(["WordDocument"]), "letter.doc"),
      "cfb55"
    );
    expect(result.success).toBe(true);
    expect(result.filePath!.endsWith(".doc")).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, result.filePath!))).toBe(true);
  });

  it("accepts Workbook and Book containers named .xls", async () => {
    const wb = await mediaLib.saveFile(
      fileOf(makeCfb(["Workbook"]), "sheet.xls"),
      "cfb55"
    );
    expect(wb.success).toBe(true);
    expect(wb.filePath!.endsWith(".xls")).toBe(true);
    const book = await mediaLib.saveFile(
      fileOf(makeCfb(["Book"]), "old.xls"),
      "cfb55"
    );
    expect(book.success).toBe(true);
    expect(book.filePath!.endsWith(".xls")).toBe(true);
  });

  it("rejects a Word container named .xls (stream/extension mismatch)", async () => {
    const result = await mediaLib.saveFile(
      fileOf(makeCfb(["WordDocument"]), "letter.xls"),
      "cfb55"
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe(NOT_OFFICE);
  });

  it("rejects an Excel container named .doc (stream/extension mismatch)", async () => {
    const result = await mediaLib.saveFile(
      fileOf(makeCfb(["Workbook"]), "sheet.doc"),
      "cfb55"
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe(NOT_OFFICE);
  });

  it("rejects a non-Office container (PowerPoint stream) named .doc", async () => {
    const result = await mediaLib.saveFile(
      fileOf(makeCfb(["PowerPoint Document"]), "slides.doc"),
      "cfb55"
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe(NOT_OFFICE);
  });

  it("rejects a CFB container claimed as .pdf", async () => {
    const result = await mediaLib.saveFile(
      fileOf(makeCfb(["WordDocument"]), "letter.pdf"),
      "cfb55"
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe(NOT_OFFICE);
  });

  it("leaves non-CFB uploads unaffected (PDF still accepted)", async () => {
    const result = await mediaLib.saveFile(
      fileOf(MINIMAL_PDF, "guide.pdf"),
      "cfb55"
    );
    expect(result.success).toBe(true);
    expect(result.filePath!.endsWith(".pdf")).toBe(true);
  });
});
