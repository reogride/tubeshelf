import path from "node:path";

export const SUPPORTED_TARGETS = ["firefox", "chrome"];

export const CHROME_PNG_ICONS = {
  16: "icons/tubeshelf-16.png",
  32: "icons/tubeshelf-32.png",
  48: "icons/tubeshelf-48.png",
  128: "icons/tubeshelf-128.png",
};

export function parseBuildTarget(argv) {
  let target = "firefox";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== "string") {
      continue;
    }
    if (arg.startsWith("--target=")) {
      target = arg.slice("--target=".length).trim().toLowerCase();
    } else if (arg === "--target") {
      const next = argv[i + 1];
      if (typeof next !== "string") {
        throw new Error(
          'Missing value after "--target" (expected firefox|chrome)',
        );
      }
      target = next.trim().toLowerCase();
      i += 1;
    }
  }

  if (!SUPPORTED_TARGETS.includes(target)) {
    throw new Error(
      `Unsupported build target "${target}". Expected one of: ${SUPPORTED_TARGETS.join(", ")}`,
    );
  }

  return target;
}

export function getDistDir(rootDir, target) {
  return path.join(rootDir, target === "chrome" ? "dist-chrome" : "dist");
}

export function buildTargetManifest(baseManifest, target) {
  const cloned = structuredClone(baseManifest);
  if (target === "firefox") {
    return cloned;
  }

  const {
    browser_specific_settings: _ignoredGecko,
    icons: _ignoredIcons,
    background: _ignoredBackground,
    action: baseAction,
    ...rest
  } = cloned;

  const chromeAction = {
    ...(baseAction ?? {}),
    default_icon: { ...CHROME_PNG_ICONS },
  };

  return {
    ...rest,
    minimum_chrome_version: "111",
    icons: { ...CHROME_PNG_ICONS },
    background: {
      service_worker: "background/index.js",
      type: "module",
    },
    action: chromeAction,
    content_scripts: [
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
    ],
  };
}
