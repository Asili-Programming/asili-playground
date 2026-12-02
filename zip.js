// Builds a .zip archive of a workspace in the browser, with no dependency. Pure: no DOM.
//
// Each file is deflated (method 8) when that makes it smaller, and stored (method 0) otherwise.
// Names are UTF-8 (flag 0x0800). Every entry has the same fixed timestamp, so the same workspace always
// gives the same bytes.

import { bytesOf, foldersOf } from "./project.js";

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const VERSION = 20; // 2.0: the version that introduces deflate
const MADE_BY = (3 << 8) | VERSION; // 3 = Unix, so the mode bits below mean something
const UTF8_FLAG = 0x0800;
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const MAX_ENTRIES = 0xffff;
const MAX_U32 = 0xffffffff;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

// CRC-32 (IEEE, as zip uses it) of a byte array.
export function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A name is a relative, "/"-separated path. A folder name ends in "/".
function checkName(name) {
  const parts = name.split("/");
  const bad =
    name === "" ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    parts.some((part, i) => part === ".." || (part === "" && i < parts.length - 1));
  if (bad) throw new Error(`zip: bad name ${JSON.stringify(name)}`);
  return name;
}

// The raw deflate of `data`, or null where CompressionStream is missing.
async function deflate(data) {
  if (typeof CompressionStream !== "function") return null;
  const packed = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

// entries: [name, bytes] pairs, in archive order. A name ending in "/" is a folder: its bytes are ignored.
export async function zipFiles(entries) {
  if (entries.length > MAX_ENTRIES) throw new Error("zip: too many entries");
  const encoder = new TextEncoder();
  const seen = new Set();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const [rawName, data] of entries) {
    const name = checkName(rawName);
    if (seen.has(name)) throw new Error(`zip: duplicate name ${JSON.stringify(name)}`);
    seen.add(name);

    const folder = name.endsWith("/");
    const raw = folder ? new Uint8Array(0) : data;
    let method = 0;
    let body = raw;
    if (raw.length > 0) {
      const packed = await deflate(raw);
      if (packed && packed.length < raw.length) {
        method = 8;
        body = packed;
      }
    }
    if (raw.length > MAX_U32 || body.length > MAX_U32 || offset > MAX_U32) {
      throw new Error("zip: too large");
    }

    const nameBytes = encoder.encode(name);
    const crc = crc32(raw);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL_SIG, true);
    local.setUint16(4, VERSION, true);
    local.setUint16(6, UTF8_FLAG, true);
    local.setUint16(8, method, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, nameBytes.length, true);
    // bytes 28-29: extra field length, 0
    parts.push(new Uint8Array(local.buffer), nameBytes, body);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, CENTRAL_SIG, true);
    dir.setUint16(4, MADE_BY, true);
    dir.setUint16(6, VERSION, true);
    dir.setUint16(8, UTF8_FLAG, true);
    dir.setUint16(10, method, true);
    dir.setUint16(12, DOS_TIME, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, body.length, true);
    dir.setUint32(24, raw.length, true);
    dir.setUint16(28, nameBytes.length, true);
    // bytes 30-37: extra length, comment length, disk number, internal attributes, all 0
    dir.setUint32(38, ((folder ? 0o40755 : 0o100644) << 16) >>> 0, true); // external attributes: Unix mode
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);

    offset += 30 + nameBytes.length + body.length;
  }

  const centralSize = central.reduce((n, part) => n + part.length, 0);
  if (offset > MAX_U32 || centralSize > MAX_U32) throw new Error("zip: too large");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END_SIG, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  // bytes 20-21: comment length, 0

  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

// The archive of a workspace: its folders (as "name/") and its files, with each file's bytes.
export function zipProject(project) {
  const folders = foldersOf(project).map((folder) => [`${folder}/`, new Uint8Array(0)]);
  const files = Object.entries(project.files).map(([name, value]) => [name, bytesOf(value)]);
  return zipFiles([...folders, ...files]);
}
