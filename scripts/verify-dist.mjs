import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { getDistDir, parseBuildTarget } from "./manifest-builder.mjs";

const rootDir = process.cwd();
const target = parseBuildTarget(process.argv.slice(2));
const distDir = getDistDir(rootDir, target);
const distDirLabel = path.relative(rootDir, distDir) || "dist";

const EXPECTED_PERMISSIONS = ["storage", "activeTab", "tabs", "clipboardWrite"];
const FORBIDDEN_PERMISSIONS = [
  "<all_urls>",
  "http://*/*",
  "https://*/*",
  "*://*/*",
  "cookies",
  "webRequest",
  "webRequestBlocking",
];
const EXPECTED_HOST_PERMISSIONS = ["https://www.youtube.com/*"];

const SHARED_REQUIRED_BUNDLES = [
  "background/index.js",
  "content/index.js",
  "popup/index.js",
  "manager/index.js",
  "content/content.css",
  "popup/popup.css",
  "manager/manager.css",
  "popup/index.html",
  "manager/index.html",
  "icons/tubeshelf.svg",
  "_locales/ko/messages.json",
  "_locales/en/messages.json",
  "manifest.json",
];

const CHROME_REQUIRED_BUNDLES = [
  ...SHARED_REQUIRED_BUNDLES,
  "content/page-bridge.js",
  "icons/tubeshelf-16.png",
  "icons/tubeshelf-32.png",
  "icons/tubeshelf-48.png",
  "icons/tubeshelf-128.png",
];

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const LOCALE_KEY_PATTERN = /^[A-Za-z0-9_@]+$/;
const MSG_TOKEN_PATTERN = /__MSG_([A-Za-z0-9_@]+)__/g;
const PLACEHOLDER_PATTERN = /\$(\d+)/g;

function extractPlaceholders(text) {
  const found = new Set();
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    if (match[1]) {
      found.add(`$${match[1]}`);
    }
  }
  return Array.from(found).sort();
}

function collectFilesRecursive(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function readJsonFile(filePath, failures) {
  if (!existsSync(filePath)) {
    failures.push(`Missing JSON file: ${path.relative(rootDir, filePath)}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    failures.push(
      `Invalid JSON in ${path.relative(rootDir, filePath)}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}

function assertNonEmptyFile(relPath, failures) {
  const fullPath = path.join(distDir, relPath);
  if (!existsSync(fullPath)) {
    failures.push(`Missing dist asset: ${distDirLabel}/${relPath}`);
    return null;
  }
  const size = statSync(fullPath).size;
  if (size <= 0) {
    failures.push(`Empty dist asset: ${distDirLabel}/${relPath}`);
    return null;
  }
  return fullPath;
}

function verifyPngIconAsset(relPath, expectedSize, failures) {
  const fullPath = assertNonEmptyFile(relPath, failures);
  if (!fullPath) {
    return;
  }
  const buf = readFileSync(fullPath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    failures.push(`Invalid PNG signature in ${distDirLabel}/${relPath}`);
    return;
  }
  const ihdrType = buf.subarray(12, 16).toString("ascii");
  if (ihdrType !== "IHDR") {
    failures.push(`Missing PNG IHDR header in ${distDirLabel}/${relPath}`);
    return;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== expectedSize || height !== expectedSize) {
    failures.push(
      `PNG dimension mismatch for ${distDirLabel}/${relPath}: expected ${expectedSize}x${expectedSize}, got ${width}x${height}`,
    );
  }
}

function verifySharedManifest(manifest, koMessages, enMessages, failures) {
  if (!manifest || typeof manifest !== "object") {
    failures.push(`${distDirLabel}/manifest.json must be a JSON object`);
    return false;
  }

  if (manifest.manifest_version !== 3) {
    failures.push(
      `manifest_version must be 3 (got ${String(manifest.manifest_version)})`,
    );
  }
  if (manifest.default_locale !== "ko") {
    failures.push(
      `default_locale must be "ko" (got ${String(manifest.default_locale)})`,
    );
  }

  const permissions = Array.isArray(manifest.permissions)
    ? manifest.permissions
    : [];
  for (const perm of EXPECTED_PERMISSIONS) {
    if (!permissions.includes(perm)) {
      failures.push(`Missing required permission "${perm}" in manifest.json`);
    }
  }
  for (const perm of permissions) {
    if (
      FORBIDDEN_PERMISSIONS.includes(perm) ||
      !EXPECTED_PERMISSIONS.includes(perm)
    ) {
      failures.push(
        `Unexpected/overbroad permission in manifest.json: ${perm}`,
      );
    }
  }

  const hostPerms = Array.isArray(manifest.host_permissions)
    ? manifest.host_permissions
    : [];
  if (
    hostPerms.length !== EXPECTED_HOST_PERMISSIONS.length ||
    !EXPECTED_HOST_PERMISSIONS.every((item) => hostPerms.includes(item))
  ) {
    failures.push(
      `host_permissions must be strictly ${JSON.stringify(EXPECTED_HOST_PERMISSIONS)}`,
    );
  }

  if (typeof manifest.action?.default_popup === "string") {
    assertNonEmptyFile(manifest.action.default_popup, failures);
  }
  for (const cs of manifest.content_scripts ?? []) {
    for (const jsFile of cs.js ?? []) {
      assertNonEmptyFile(jsFile, failures);
    }
    for (const cssFile of cs.css ?? []) {
      assertNonEmptyFile(cssFile, failures);
    }
  }

  const serializedManifest = JSON.stringify(manifest);
  for (const match of serializedManifest.matchAll(MSG_TOKEN_PATTERN)) {
    const key = match[1];
    if (!key) {
      continue;
    }
    if (!koMessages?.[key]?.message) {
      failures.push(
        `Manifest token __MSG_${key}__ missing in ${distDirLabel}/_locales/ko/messages.json`,
      );
    }
    if (!enMessages?.[key]?.message) {
      failures.push(
        `Manifest token __MSG_${key}__ missing in ${distDirLabel}/_locales/en/messages.json`,
      );
    }
  }

  return true;
}

function verifyFirefoxManifest(manifest, failures) {
  const gecko = manifest.browser_specific_settings?.gecko;
  if (!gecko || typeof gecko.id !== "string" || gecko.id.trim().length === 0) {
    failures.push("Missing browser_specific_settings.gecko.id");
  } else if (gecko.id.trim() === "tubeshelf@local") {
    failures.push(
      'browser_specific_settings.gecko.id must use a globally unique ID instead of placeholder "tubeshelf@local"',
    );
  }
  const minVer = Number.parseFloat(String(gecko?.strict_min_version ?? "0"));
  if (!Number.isFinite(minVer) || minVer < 140) {
    failures.push(
      `browser_specific_settings.gecko.strict_min_version must be >= 140.0 for AMO data_collection_permissions (got ${String(gecko?.strict_min_version)})`,
    );
  }
  const requiredDataCollection = gecko?.data_collection_permissions?.required;
  if (
    !Array.isArray(requiredDataCollection) ||
    requiredDataCollection.length !== 1 ||
    requiredDataCollection[0] !== "none"
  ) {
    failures.push(
      'browser_specific_settings.gecko.data_collection_permissions.required must be ["none"]',
    );
  }

  if (manifest.background?.type !== "module") {
    failures.push('background.type must be "module" for Firefox MV3 ESM');
  }
  for (const script of manifest.background?.scripts ?? []) {
    assertNonEmptyFile(script, failures);
  }
  for (const iconPath of Object.values(manifest.icons ?? {})) {
    if (typeof iconPath === "string") {
      assertNonEmptyFile(iconPath, failures);
    }
  }
  for (const iconPath of Object.values(manifest.action?.default_icon ?? {})) {
    if (typeof iconPath === "string") {
      assertNonEmptyFile(iconPath, failures);
    }
  }
}

function verifyChromeManifest(manifest, failures) {
  if (manifest.browser_specific_settings !== undefined) {
    failures.push("Chrome MV3 manifest must omit browser_specific_settings");
  }

  const minChromeVer = Number.parseFloat(
    String(manifest.minimum_chrome_version ?? "0"),
  );
  if (!Number.isFinite(minChromeVer) || minChromeVer < 111) {
    failures.push(
      `minimum_chrome_version must be >= 111 (got ${String(manifest.minimum_chrome_version)})`,
    );
  }

  if (manifest.background?.scripts !== undefined) {
    failures.push("Chrome MV3 manifest must not specify background.scripts");
  }
  if (manifest.background?.service_worker !== "background/index.js") {
    failures.push(
      `Chrome MV3 background.service_worker must be "background/index.js" (got ${String(manifest.background?.service_worker)})`,
    );
  } else {
    assertNonEmptyFile(manifest.background.service_worker, failures);
  }
  if (manifest.background?.type !== "module") {
    failures.push('Chrome MV3 background.type must be "module"');
  }

  const expectedIconSizes = [16, 32, 48, 128];
  for (const iconMapName of ["icons", "action.default_icon"]) {
    const iconMap =
      iconMapName === "icons" ? manifest.icons : manifest.action?.default_icon;
    if (!iconMap || typeof iconMap !== "object") {
      failures.push(`Missing ${iconMapName} in Chrome MV3 manifest`);
      continue;
    }
    for (const size of expectedIconSizes) {
      const iconPath = iconMap[String(size)];
      if (typeof iconPath !== "string" || iconPath.endsWith(".svg")) {
        failures.push(
          `Chrome MV3 ${iconMapName}[${size}] must be a raster PNG path (got ${String(iconPath)})`,
        );
        continue;
      }
      verifyPngIconAsset(iconPath, size, failures);
    }
  }

  const contentScripts = Array.isArray(manifest.content_scripts)
    ? manifest.content_scripts
    : [];
  const hasMainBridge = contentScripts.some(
    (entry) =>
      entry.world === "MAIN" &&
      entry.run_at === "document_start" &&
      Array.isArray(entry.js) &&
      entry.js.includes("content/page-bridge.js"),
  );
  if (!hasMainBridge) {
    failures.push(
      'Chrome MV3 manifest must register content/page-bridge.js in world "MAIN" at "document_start"',
    );
  }

  const hasIsolatedContent = contentScripts.some(
    (entry) =>
      entry.world !== "MAIN" &&
      Array.isArray(entry.js) &&
      entry.js.includes("content/index.js") &&
      Array.isArray(entry.css) &&
      entry.css.includes("content/content.css"),
  );
  if (!hasIsolatedContent) {
    failures.push(
      "Chrome MV3 manifest must register isolated content/index.js with content/content.css",
    );
  }
}

function verifyLocales(koMessages, enMessages, failures) {
  if (!koMessages || typeof koMessages !== "object") {
    failures.push(`Invalid ${distDirLabel}/_locales/ko/messages.json`);
    return 0;
  }
  if (!enMessages || typeof enMessages !== "object") {
    failures.push(`Invalid ${distDirLabel}/_locales/en/messages.json`);
    return 0;
  }

  const koKeys = Object.keys(koMessages);
  const enKeys = Object.keys(enMessages);

  for (const key of koKeys) {
    if (!LOCALE_KEY_PATTERN.test(key)) {
      failures.push(`Invalid i18n key format in ko: "${key}"`);
    }
    const koEntry = koMessages[key];
    if (typeof koEntry?.message !== "string" || koEntry.message.trim() === "") {
      failures.push(`Empty message for ko key: "${key}"`);
    }
    if (!Object.hasOwn(enMessages, key)) {
      failures.push(
        `Missing key "${key}" in ${distDirLabel}/_locales/en/messages.json`,
      );
      continue;
    }
    const enEntry = enMessages[key];
    if (typeof enEntry?.message !== "string" || enEntry.message.trim() === "") {
      failures.push(`Empty message for en key: "${key}"`);
      continue;
    }
    const koPlaceholders = extractPlaceholders(koEntry.message);
    const enPlaceholders = extractPlaceholders(enEntry.message);
    if (koPlaceholders.join(",") !== enPlaceholders.join(",")) {
      failures.push(
        `Placeholder mismatch for "${key}": ko=[${koPlaceholders.join(",")}] vs en=[${enPlaceholders.join(",")}]`,
      );
    }
  }

  for (const key of enKeys) {
    if (!Object.hasOwn(koMessages, key)) {
      failures.push(
        `Extra key "${key}" in ${distDirLabel}/_locales/en/messages.json`,
      );
    }
  }

  return koKeys.length;
}

function verifyIifeBundle(relPath, failures) {
  const fullPath = path.join(distDir, relPath);
  if (!existsSync(fullPath)) {
    return;
  }
  const source = readFileSync(fullPath, "utf8");
  if (/^\s*(?:import|export)\s/m.test(source)) {
    failures.push(
      `${distDirLabel}/${relPath} contains top-level import/export syntax (expected IIFE)`,
    );
  }
}

function verifyBundles(failures) {
  const requiredBundles =
    target === "chrome" ? CHROME_REQUIRED_BUNDLES : SHARED_REQUIRED_BUNDLES;

  for (const rel of requiredBundles) {
    assertNonEmptyFile(rel, failures);
  }

  for (const cssRel of [
    "content/content.css",
    "popup/popup.css",
    "manager/manager.css",
  ]) {
    const cssFull = path.join(distDir, cssRel);
    if (existsSync(cssFull)) {
      const content = readFileSync(cssFull, "utf8");
      if (!content.includes("--yt-bg") || !content.includes("--ts-today-bg")) {
        failures.push(
          `CSS bundle missing injected tokens: ${distDirLabel}/${cssRel}`,
        );
      }
    }
  }

  verifyIifeBundle("content/index.js", failures);
  if (target === "chrome") {
    verifyIifeBundle("content/page-bridge.js", failures);
  }

  for (const filePath of collectFilesRecursive(distDir)) {
    if (filePath.endsWith(".map")) {
      failures.push(
        `Unexpected sourcemap in production dist: ${path.relative(rootDir, filePath)}`,
      );
    }
    if (filePath.endsWith(".js")) {
      const source = readFileSync(filePath, "utf8");
      if (
        /from\s+["']node:/.test(source) ||
        /require\(["']node:/.test(source)
      ) {
        failures.push(
          `Node built-in import leaked into browser bundle: ${path.relative(rootDir, filePath)}`,
        );
      }
    }
  }
}

function main() {
  const failures = [];

  if (!existsSync(distDir)) {
    process.stderr.write(
      `FAIL: ${distDirLabel}/ directory does not exist. Run npm run build${
        target === "chrome" ? ":chrome" : ""
      } first.\n`,
    );
    process.exit(1);
  }

  verifyBundles(failures);

  const manifest = readJsonFile(path.join(distDir, "manifest.json"), failures);
  const koMessages = readJsonFile(
    path.join(distDir, "_locales/ko/messages.json"),
    failures,
  );
  const enMessages = readJsonFile(
    path.join(distDir, "_locales/en/messages.json"),
    failures,
  );

  const localeKeyCount = verifyLocales(koMessages, enMessages, failures);
  if (verifySharedManifest(manifest, koMessages, enMessages, failures)) {
    if (target === "chrome") {
      verifyChromeManifest(manifest, failures);
    } else {
      verifyFirefoxManifest(manifest, failures);
    }
  }

  if (failures.length > 0) {
    process.stderr.write(
      `FAIL: ${distDirLabel} (${target}) package integrity verification failed (${failures.length} issue(s)):\n`,
    );
    for (const issue of failures) {
      process.stderr.write(`  - ${issue}\n`);
    }
    process.exit(1);
  }

  const distFiles = collectFilesRecursive(distDir);
  const targetLabel = target === "chrome" ? "Chrome MV3" : "Firefox MV3";
  process.stdout.write(
    `PASS: ${distDirLabel}/ verified (${distFiles.length} files, ${localeKeyCount} ko/en locale keys, ${targetLabel} manifest OK)\n`,
  );
}

main();
