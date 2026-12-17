import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTargetManifest,
  parseBuildTarget,
} from "../scripts/manifest-builder.mjs";
import { createZipBuffer } from "../scripts/pack-firefox.mjs";

interface ManifestShape {
  manifest_version: number;
  default_locale: string;
  minimum_chrome_version?: string;
  icons?: Record<string, string>;
  background?: {
    scripts?: string[];
    service_worker?: string;
    type?: string;
  };
  action?: {
    default_icon?: Record<string, string>;
    default_title?: string;
    default_popup?: string;
  };
  content_scripts?: Array<{
    matches?: string[];
    js?: string[];
    css?: string[];
    world?: string;
    run_at?: string;
  }>;
  browser_specific_settings?: {
    gecko?: {
      id?: string;
      strict_min_version?: string;
      data_collection_permissions?: {
        required?: string[];
      };
    };
  };
}

describe("manifest and target icon smoke check", () => {
  it("targets Firefox Manifest V3 with gecko settings and TubeShelf SVG icons", () => {
    const publicDir = path.join(process.cwd(), "public");
    const manifestPath = path.join(publicDir, "manifest.json");
    const raw = readFileSync(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as ManifestShape;

    expect(parsed.manifest_version).toBe(3);
    expect(parsed.default_locale).toBe("ko");
    expect(parsed.browser_specific_settings?.gecko?.id).toBe(
      "{8f4a2e6c-7b1d-4d93-a5c2-3e9f60b81d4a}",
    );
    expect(parsed.browser_specific_settings?.gecko?.strict_min_version).toBe(
      "140.0",
    );
    expect(
      parsed.browser_specific_settings?.gecko?.data_collection_permissions,
    ).toEqual({
      required: ["none"],
    });

    expect(parsed.icons?.["48"]).toBe("icons/tubeshelf.svg");
    expect(parsed.icons?.["96"]).toBe("icons/tubeshelf.svg");
    expect(parsed.action?.default_icon?.["16"]).toBe("icons/tubeshelf.svg");
    expect(parsed.action?.default_icon?.["32"]).toBe("icons/tubeshelf.svg");

    const svgPath = path.join(publicDir, "icons", "tubeshelf.svg");
    expect(existsSync(svgPath)).toBe(true);
    const svgContent = readFileSync(svgPath, "utf8");
    expect(svgContent).toContain("<svg");
  });

  it("transforms manifest cleanly for Chrome MV3 and ships valid raster PNG icons", () => {
    const publicDir = path.join(process.cwd(), "public");
    const baseManifest = JSON.parse(
      readFileSync(path.join(publicDir, "manifest.json"), "utf8"),
    ) as Record<string, unknown>;

    expect(parseBuildTarget([])).toBe("firefox");
    expect(parseBuildTarget(["--target=chrome"])).toBe("chrome");
    expect(parseBuildTarget(["--target", "firefox"])).toBe("firefox");
    expect(() => parseBuildTarget(["--target=safari"])).toThrow();

    const chromeManifest = buildTargetManifest(
      baseManifest,
      "chrome",
    ) as unknown as ManifestShape;

    expect(chromeManifest.manifest_version).toBe(3);
    expect(chromeManifest.minimum_chrome_version).toBe("111");
    expect(chromeManifest.browser_specific_settings).toBeUndefined();
    expect(chromeManifest.background).toEqual({
      service_worker: "background/index.js",
      type: "module",
    });
    expect(chromeManifest.icons).toEqual({
      "16": "icons/tubeshelf-16.png",
      "32": "icons/tubeshelf-32.png",
      "48": "icons/tubeshelf-48.png",
      "128": "icons/tubeshelf-128.png",
    });
    expect(chromeManifest.action?.default_icon).toEqual(chromeManifest.icons);
    expect(chromeManifest.content_scripts).toEqual([
      {
        matches: ["https://www.youtube.com/*"],
        js: ["content/page-bridge.js"],
        world: "MAIN",
        run_at: "document_start",
      },
      {
        matches: ["https://www.youtube.com/*"],
        js: ["content/index.js"],
        css: ["content/content.css"],
        run_at: "document_idle",
      },
    ]);

    const pngSig = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    for (const size of [16, 32, 48, 128]) {
      const iconPath = path.join(publicDir, "icons", `tubeshelf-${size}.png`);
      expect(existsSync(iconPath)).toBe(true);
      const bytes = readFileSync(iconPath);
      expect(bytes.subarray(0, 8).equals(pngSig)).toBe(true);
      expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
  });

  it("creates valid POSIX-path ZIP archives with root entries and EOCD signature", () => {
    const zipBuffer = createZipBuffer([
      {
        name: "_locales\\ko\\messages.json",
        data: '{"extName":{"message":"TubeShelf"}}',
      },
      { name: "/manifest.json", data: '{"manifest_version":3}' },
    ]);

    // Local file header signature (PK\x03\x04) & EOCD signature (PK\x05\x06)
    expect(zipBuffer.readUInt32LE(0)).toBe(0x04034b50);
    const eocdOffset = zipBuffer.length - 22;
    expect(zipBuffer.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    expect(zipBuffer.readUInt16LE(eocdOffset + 10)).toBe(2);

    const serializedText = zipBuffer.toString("latin1");
    expect(serializedText).toContain("_locales/ko/messages.json");
    expect(serializedText).toContain("manifest.json");
    expect(serializedText).not.toContain("_locales\\ko\\messages.json");
  });
});
