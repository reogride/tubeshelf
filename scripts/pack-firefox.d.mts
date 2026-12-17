export interface ZipInputEntry {
  name: string;
  data: Buffer | string;
  mtime?: Date;
}

export interface PackFirefoxSummary {
  version: string;
  addonZipPath: string;
  addonEntryCount: number;
  addonBytes: number;
  sourceZipPath: string;
  sourceEntryCount: number;
  sourceBytes: number;
}

export function createZipBuffer(entries: readonly ZipInputEntry[]): Buffer;

export function packFirefoxRelease(rootDir?: string): PackFirefoxSummary;
