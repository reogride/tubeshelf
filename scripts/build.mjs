import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import * as esbuild from "esbuild";
import {
  buildTargetManifest,
  getDistDir,
  parseBuildTarget,
} from "./manifest-builder.mjs";

const rootDir = process.cwd();
const target = parseBuildTarget(process.argv.slice(2));
const distDir = getDistDir(rootDir, target);
const publicDir = path.join(rootDir, "public");
const tokensCssPath = path.join(rootDir, "src/ui/styles/tokens.css");
const watchMode = process.argv.includes("--watch");
const esbuildTarget = target === "chrome" ? "chrome111" : "firefox109";

function copyPublicAssets() {
  mkdirSync(distDir, { recursive: true });
  cpSync(publicDir, distDir, { recursive: true });

  const baseManifest = JSON.parse(
    readFileSync(path.join(publicDir, "manifest.json"), "utf8"),
  );
  const targetManifest = buildTargetManifest(baseManifest, target);
  writeFileSync(
    path.join(distDir, "manifest.json"),
    `${JSON.stringify(targetManifest, null, 2)}\n`,
    "utf8",
  );

  const tokensCss = readFileSync(tokensCssPath, "utf8");
  const contentCssPath = path.join(distDir, "content/content.css");
  const baseContentCss = readFileSync(contentCssPath, "utf8");
  writeFileSync(contentCssPath, `${tokensCss}\n${baseContentCss}`, "utf8");

  const popupCssPath = path.join(distDir, "popup/popup.css");
  const basePopupCss = readFileSync(popupCssPath, "utf8");
  writeFileSync(popupCssPath, `${tokensCss}\n${basePopupCss}`, "utf8");

  const managerCssPath = path.join(distDir, "manager/manager.css");
  const baseManagerCss = readFileSync(managerCssPath, "utf8");
  writeFileSync(managerCssPath, `${tokensCss}\n${baseManagerCss}`, "utf8");
}

async function runBuild() {
  if (!watchMode) {
    rmSync(distDir, { recursive: true, force: true });
  }
  copyPublicAssets();

  const esmCtx = await esbuild.context({
    entryPoints: {
      "background/index": path.join(rootDir, "src/background/index.ts"),
      "popup/index": path.join(rootDir, "src/popup/index.ts"),
      "manager/index": path.join(rootDir, "src/manager/index.ts"),
    },
    outdir: distDir,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: esbuildTarget,
    sourcemap: watchMode,
  });

  const contentEntryPoints = {
    "content/index": path.join(rootDir, "src/content/index.ts"),
    ...(target === "chrome"
      ? {
          "content/page-bridge": path.join(
            rootDir,
            "src/content/page-bridge.ts",
          ),
        }
      : {}),
  };

  const contentCtx = await esbuild.context({
    entryPoints: contentEntryPoints,
    outdir: distDir,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: esbuildTarget,
    sourcemap: watchMode,
  });

  await Promise.all([esmCtx.rebuild(), contentCtx.rebuild()]);

  if (watchMode) {
    await Promise.all([esmCtx.watch(), contentCtx.watch()]);
    return;
  }

  await Promise.all([esmCtx.dispose(), contentCtx.dispose()]);
}

await runBuild();
