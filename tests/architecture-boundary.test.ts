import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FORBIDDEN_GLOBALS = [
  /\bdocument\./,
  /\bwindow\./,
  /\bbrowser\./,
  /\bchrome\./,
];

function collectTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("architecture boundary: src/domain purity", () => {
  it("does not reference DOM or WebExtension globals inside src/domain", () => {
    const domainDir = path.join(process.cwd(), "src", "domain");
    const files = collectTsFiles(domainDir);

    const violations: string[] = [];
    for (const filePath of files) {
      const content = readFileSync(filePath, "utf8");
      for (const pattern of FORBIDDEN_GLOBALS) {
        if (pattern.test(content)) {
          violations.push(
            `${path.relative(process.cwd(), filePath)} matches ${pattern}`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("architecture boundary: extension runtime seam", () => {
  it("keeps direct browser/chrome global calls isolated inside src/shared/runtime/", () => {
    const srcDir = path.join(process.cwd(), "src");
    const runtimeDir = path.join(srcDir, "shared", "runtime");
    const files = collectTsFiles(srcDir);

    const violations: string[] = [];
    for (const filePath of files) {
      if (filePath.startsWith(runtimeDir + path.sep)) {
        continue;
      }
      const content = readFileSync(filePath, "utf8");
      if (/\bbrowser(?:\?\.|\.)|\bchrome(?:\?\.|\.)/.test(content)) {
        violations.push(path.relative(process.cwd(), filePath));
      }
    }

    expect(violations).toEqual([]);
  });
});
