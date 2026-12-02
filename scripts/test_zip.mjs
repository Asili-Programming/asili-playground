// Checks for zip.js under Node: the CRC-32 check value, a round trip through a small reader that
// follows the zip structure, the names it refuses, and a workspace's folders and files.
//   node scripts/test_zip.mjs
import assert from "node:assert/strict";
import { crc32, zipFiles, zipProject } from "../zip.js";
import { newProject, addFile, addFolder } from "../project.js";

// Reads an archive the way a zip tool does: end record, central directory, then each local header.
async function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  assert.ok(end >= 0, "end record found");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50, "central directory header");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));

    assert.equal(view.getUint32(local, true), 0x04034b50, `local header for ${name}`);
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const body = bytes.subarray(start, start + packedSize);
    let data = body;
    if (method === 8) {
      const inflated = new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      data = new Uint8Array(await new Response(inflated).arrayBuffer());
    } else {
      assert.equal(method, 0, `method for ${name}`);
    }
    assert.equal(data.length, size, `size of ${name}`);
    assert.equal(crc32(data), crc, `crc of ${name}`);
    entries.set(name, { method, data });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// The standard check value of CRC-32.
assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
assert.equal(crc32(new Uint8Array(0)), 0);

// Text that compresses, and bytes that do not (so they are stored).
const text = new TextEncoder().encode("chapisha(\"habari\")\n".repeat(200));
// A seeded xorshift stream: no repeats for deflate to find, so this one is stored.
const noise = new Uint8Array(300);
for (let i = 0, x = 0x2545f491; i < noise.length; i++) {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  noise[i] = x & 0xff;
}
const archive = await zipFiles([
  ["lib/", new Uint8Array(0)],
  ["kuu.as", text],
  ["lib/data.bin", noise],
  ["habari 🌍.txt", new TextEncoder().encode("ñ")],
]);
const got = await unzip(archive);
assert.deepEqual([...got.keys()], ["lib/", "kuu.as", "lib/data.bin", "habari 🌍.txt"], "names and order");
assert.deepEqual(got.get("kuu.as").data, text, "compressed text comes back");
assert.equal(got.get("kuu.as").method, 8, "text is deflated");
assert.deepEqual(got.get("lib/data.bin").data, noise, "binary comes back");
assert.equal(got.get("lib/data.bin").method, 0, "incompressible data is stored");
assert.deepEqual(got.get("habari 🌍.txt").data, new TextEncoder().encode("ñ"), "UTF-8 name and data");
assert.equal(got.get("lib/").data.length, 0, "folder entry is empty");

// An empty archive is still a valid archive.
assert.equal((await unzip(await zipFiles([]))).size, 0);

// Names that would escape the archive, or are not paths, are refused.
for (const bad of ["", "/abs.as", "a/../b.as", "a//b.as", "a\\b.as", "x\0y"]) {
  await assert.rejects(zipFiles([[bad, new Uint8Array(0)]]), /bad name/, JSON.stringify(bad));
}
await assert.rejects(
  zipFiles([["a.as", new Uint8Array(1)], ["a.as", new Uint8Array(1)]]),
  /duplicate name/,
);

// A workspace: its folders (including an empty one) and its files, with the entry file.
const project = newProject("Hesabu", "2026-01-01T00:00:00.000Z");
addFile(project, "lib/msaidizi.as", "umma kazi a() {}\n");
addFile(project, "picha.bin", { base64: btoa("\u0000\u0001ÿ") });
addFolder(project, "tupu");
const fromProject = await unzip(await zipProject(project));
assert.deepEqual(
  [...fromProject.keys()].sort(),
  ["lib/", "tupu/", ...Object.keys(project.files)].sort(),
  "workspace names: folders, then every file",
);
assert.equal(
  new TextDecoder().decode(fromProject.get("lib/msaidizi.as").data),
  "umma kazi a() {}\n",
  "project text file",
);
assert.deepEqual(fromProject.get("picha.bin").data, Uint8Array.from([0, 1, 255]), "project binary file");

// The same workspace always gives the same bytes.
assert.deepEqual(await zipProject(project), await zipProject(project), "deterministic output");

console.log("zip: ok");
