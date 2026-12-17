import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toPosixEntryName(rawName) {
  const normalized = rawName.replaceAll("\\", "/").replace(/^\/+/, "");
  if (
    normalized.length === 0 ||
    normalized.split("/").some((segment) => segment === "..")
  ) {
    throw new Error(`Invalid ZIP entry path: "${rawName}"`);
  }
  return normalized;
}

function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a deterministic, POSIX-path (`/`), UTF-8 ZIP archive buffer with zero external dependencies.
 */
export function createZipBuffer(entries) {
  const sorted = [...entries]
    .map((entry) => ({
      name: toPosixEntryName(entry.name),
      data: Buffer.isBuffer(entry.data)
        ? entry.data
        : Buffer.from(entry.data, "utf8"),
      mtime: entry.mtime instanceof Date ? entry.mtime : new Date(),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of sorted) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const uncompressed = entry.data;
    const checksum = crc32(uncompressed);
    const deflated = deflateRawSync(uncompressed, { level: 9 });
    const useDeflate = deflated.length < uncompressed.length;
    const method = useDeflate ? 8 : 0;
    const compressed = useDeflate ? deflated : uncompressed;
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBytes, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset >>> 0, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

function collectDirectoryEntries(baseDir, prefix = "") {
  const results = [];
  for (const dirEntry of readdirSync(baseDir, { withFileTypes: true })) {
    const fullPath = path.join(baseDir, dirEntry.name);
    const entryName = prefix ? `${prefix}/${dirEntry.name}` : dirEntry.name;
    if (dirEntry.isDirectory()) {
      results.push(...collectDirectoryEntries(fullPath, entryName));
    } else if (dirEntry.isFile()) {
      if (dirEntry.name.endsWith(".map")) {
        continue;
      }
      results.push({
        name: entryName,
        data: readFileSync(fullPath),
        mtime: statSync(fullPath).mtime,
      });
    }
  }
  return results;
}

function buildAmoInstructionsText(version) {
  return [
    `TubeShelf Firefox Add-on v${version} - Build Instructions`,
    "===================================================",
    "",
    "Environment:",
    "- Node.js 20+ (tested on Node.js 22+ / npm 10+)",
    "- OS: Windows / macOS / Linux",
    "",
    "Reproduce the Firefox build (`dist/`):",
    "1. npm ci (or `npm ci --ignore-scripts`)",
    "2. npm run build:firefox",
    "3. npm run verify:dist:firefox",
    "",
    "Bundler details:",
    "- esbuild compiles TypeScript sources under `src/` directly into `dist/`:",
    "  - `src/background/index.ts` -> `dist/background/index.js` (ESM, target firefox109)",
    "  - `src/popup/index.ts` -> `dist/popup/index.js` (ESM, target firefox109)",
    "  - `src/manager/index.ts` -> `dist/manager/index.js` (ESM, target firefox109)",
    "  - `src/content/index.ts` -> `dist/content/index.js` (IIFE, target firefox109)",
    "- Static assets and locales are copied from `public/` into `dist/`,",
    "  with `src/ui/styles/tokens.css` prepended to extension stylesheets.",
    "",
    "No minification/obfuscation flags are passed to esbuild (`minify: false`).",
    "",
  ].join("\n");
}

export function packFirefoxRelease(rootDir = process.cwd()) {
  const distDir = path.join(rootDir, "dist");
  const distManifestPath = path.join(distDir, "manifest.json");
  if (!existsSync(distManifestPath)) {
    throw new Error(
      "Missing dist/manifest.json. Run `npm run build:firefox` before packing.",
    );
  }

  const manifest = JSON.parse(readFileSync(distManifestPath, "utf8"));
  const version =
    typeof manifest.version === "string" && manifest.version.trim().length > 0
      ? manifest.version.trim()
      : "0.0.0";

  const releaseDir = path.join(rootDir, "release");
  mkdirSync(releaseDir, { recursive: true });

  const distEntries = collectDirectoryEntries(distDir);
  const addonZipPath = path.join(
    releaseDir,
    `tubeshelf-firefox-v${version}.zip`,
  );
  const addonBuffer = createZipBuffer(distEntries);
  writeFileSync(addonZipPath, addonBuffer);

  const sourceEntries = [];
  for (const relFile of [
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "biome.json",
  ]) {
    const absPath = path.join(rootDir, relFile);
    if (existsSync(absPath)) {
      sourceEntries.push({
        name: relFile,
        data: readFileSync(absPath),
        mtime: statSync(absPath).mtime,
      });
    }
  }
  for (const relDir of ["src", "public", "scripts"]) {
    const absDir = path.join(rootDir, relDir);
    if (existsSync(absDir)) {
      sourceEntries.push(...collectDirectoryEntries(absDir, relDir));
    }
  }
  sourceEntries.push({
    name: "AMO_BUILD_INSTRUCTIONS.txt",
    data: buildAmoInstructionsText(version),
    mtime: new Date(),
  });

  const sourceZipPath = path.join(
    releaseDir,
    `tubeshelf-source-v${version}.zip`,
  );
  const sourceBuffer = createZipBuffer(sourceEntries);
  writeFileSync(sourceZipPath, sourceBuffer);

  return {
    version,
    addonZipPath,
    addonEntryCount: distEntries.length,
    addonBytes: addonBuffer.length,
    sourceZipPath,
    sourceEntryCount: sourceEntries.length,
    sourceBytes: sourceBuffer.length,
  };
}

const isCliEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  const summary = packFirefoxRelease(process.cwd());
  process.stdout.write(
    `PACKED: ${path.relative(process.cwd(), summary.addonZipPath)} (${summary.addonEntryCount} files, ${summary.addonBytes} bytes)\n`,
  );
  process.stdout.write(
    `PACKED: ${path.relative(process.cwd(), summary.sourceZipPath)} (${summary.sourceEntryCount} files, ${summary.sourceBytes} bytes)\n`,
  );
}
