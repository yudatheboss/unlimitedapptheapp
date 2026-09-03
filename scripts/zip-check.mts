/**
 * Proves `src/lib/zip.ts` writes archives that real tools accept.
 *
 * The zip format is written by hand there, so the only test worth having is the
 * system `unzip`: it verifies every CRC, walks the central directory and
 * extracts. Reading the byte offsets back with our own code would only prove
 * that we agree with ourselves.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/zip-check.mts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ZipBuilder, crc32, safeEntryName } from "../src/lib/zip.ts";

let failures = 0;
const check = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}: got ${JSON.stringify(got)}${ok ? "" : `, want ${JSON.stringify(want)}`}`);
};

/* The standard check value for CRC-32: "123456789" is 0xCBF43926. */
check("crc32 of the standard vector", crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
check("crc32 of nothing", crc32(new Uint8Array(0)), 0);

check("a traversal cannot survive a name", safeEntryName("../../etc/passwd"), "etc/passwd");
check("nor a leading slash", safeEntryName("/tmp/x.pdf"), "tmp/x.pdf");
check("backslashes are separators too", safeEntryName("a\\b.pdf"), "a/b.pdf");
check("an empty name still names something", safeEntryName("   "), "file");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zipcheck-"));
const zip = new ZipBuilder();
const hello = new TextEncoder().encode("hello, world\n");
/* Binary, and deliberately containing the local-header signature: a builder that
   scanned for signatures rather than tracking offsets would corrupt this. */
const binary = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 255, 128, 7, 0, 0, 13]);
zip.addFile("notes.txt", hello);
zip.addFile("deals/binary.bin", binary);
check("a repeated name is kept, not replaced", zip.addFile("notes.txt", hello), "notes (2).txt");
check("three entries", zip.count, 3);

const file = path.join(dir, "out.zip");
fs.writeFileSync(file, zip.build());

/* -t verifies every CRC in the archive. */
const t = execFileSync("unzip", ["-t", file], { encoding: "utf8" });
check("unzip reports no errors", /No errors detected in compressed data/.test(t), true);

execFileSync("unzip", ["-q", "-o", file, "-d", path.join(dir, "out")]);
check("the text came back byte for byte",
  fs.readFileSync(path.join(dir, "out", "notes.txt"), "utf8"), "hello, world\n");
check("the duplicate came back too",
  fs.readFileSync(path.join(dir, "out", "notes (2).txt"), "utf8"), "hello, world\n");
check("the binary survived a signature in its own bytes",
  [...fs.readFileSync(path.join(dir, "out", "deals", "binary.bin"))], [...binary]);

const empty = new ZipBuilder().build();
fs.writeFileSync(path.join(dir, "empty.zip"), empty);
check("an empty archive is still a valid one",
  /zipfile is empty|No errors/.test(
    (() => { try { return execFileSync("unzip", ["-t", path.join(dir, "empty.zip")], { encoding: "utf8" }); }
             catch (e) { return String((e as { stdout?: string }).stdout ?? ""); } })()
  ), true);

fs.rmSync(dir, { recursive: true, force: true });
console.log(failures === 0 ? "\nALL PASS\n" : `\n${failures} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
