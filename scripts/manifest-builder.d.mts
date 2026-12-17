export type BuildTarget = "firefox" | "chrome";

export const SUPPORTED_TARGETS: readonly BuildTarget[];

export const CHROME_PNG_ICONS: Readonly<
  Record<"16" | "32" | "48" | "128", string>
>;

export function parseBuildTarget(argv: readonly string[]): BuildTarget;

export function getDistDir(rootDir: string, target: BuildTarget): string;

export function buildTargetManifest(
  baseManifest: Record<string, unknown>,
  target: BuildTarget,
): Record<string, unknown>;
