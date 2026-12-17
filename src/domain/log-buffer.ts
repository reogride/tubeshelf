export const LOG_LEVELS = [
  "OFF",
  "ERROR",
  "WARN",
  "INFO",
  "DEBUG",
  "TRACE",
] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];
export type ActiveLogLevel = Exclude<LogLevel, "OFF">;

export const LOG_SLOT_MAX_BYTES = 1_048_576;

export interface LogStore {
  active: string;
  archive: string;
}

export interface LogUsage {
  activeBytes: number;
  archiveBytes: number;
  maxBytesPerSlot: number;
}

const utf8Encoder = new TextEncoder();

const kstPartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function isLogLevel(value: unknown): value is LogLevel {
  return (
    typeof value === "string" && LOG_LEVELS.some((level) => level === value)
  );
}

export function shouldLog(
  configured: LogLevel,
  entryLevel: ActiveLogLevel,
): boolean {
  if (configured === "OFF") {
    return false;
  }
  return LOG_LEVELS.indexOf(entryLevel) <= LOG_LEVELS.indexOf(configured);
}

export function formatKstTimestamp(date: Date): string {
  const parts = kstPartsFormatter.formatToParts(date);
  let year = "0000";
  let month = "00";
  let day = "00";
  let hour = "00";
  let minute = "00";
  let second = "00";

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = part.value;
        break;
      case "month":
        month = part.value;
        break;
      case "day":
        day = part.value;
        break;
      case "hour":
        hour = part.value;
        break;
      case "minute":
        minute = part.value;
        break;
      case "second":
        second = part.value;
        break;
      default:
        break;
    }
  }

  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${year}-${month}-${day} ${hour}:${minute}:${second}.${ms} KST`;
}

function serializeContext(context: Record<string, unknown>): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(context, (_key, value: unknown) => {
      if (value instanceof Error) {
        return {
          name: value.name,
          message: value.message,
        };
      }
      if (typeof value === "object" && value !== null) {
        if (seen.has(value)) {
          return "[Circular]";
        }
        seen.add(value);
      }
      return value;
    });
  } catch {
    return '{"error":"unserializable_context"}';
  }
}

export function formatLogLine(params: {
  date: Date;
  level: ActiveLogLevel;
  module: string;
  message: string;
  context?: Record<string, unknown>;
}): string {
  const timestamp = formatKstTimestamp(params.date);
  const cleanModule = params.module.replace(/\r?\n/g, " ").trim() || "app";
  const cleanMessage = params.message.replace(/\r?\n/g, " ");
  const prefix = `[${timestamp}] [${params.level}] [${cleanModule}] ${cleanMessage}`;

  if (!params.context || Object.keys(params.context).length === 0) {
    return prefix;
  }

  return `${prefix} ${serializeContext(params.context)}`;
}

export function getUtf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function truncateToUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) {
    return "";
  }
  if (getUtf8ByteLength(text) <= maxBytes) {
    return text;
  }

  let totalBytes = 0;
  let result = "";
  for (const char of text) {
    const charBytes = getUtf8ByteLength(char);
    if (totalBytes + charBytes > maxBytes) {
      break;
    }
    totalBytes += charBytes;
    result += char;
  }
  return result;
}

export function appendLogEntry(
  store: LogStore,
  line: string,
  maxBytes: number = LOG_SLOT_MAX_BYTES,
): LogStore {
  if (maxBytes <= 0) {
    return { active: "", archive: "" };
  }

  const normalizedLine = truncateToUtf8Bytes(line, maxBytes);
  const candidate =
    store.active.length === 0
      ? normalizedLine
      : `${store.active}\n${normalizedLine}`;

  if (getUtf8ByteLength(candidate) <= maxBytes) {
    return {
      active: candidate,
      archive: store.archive,
    };
  }

  return {
    active: normalizedLine,
    archive: truncateToUtf8Bytes(store.active, maxBytes),
  };
}

export function exportLogText(store: LogStore): string {
  if (store.archive.length === 0) {
    return store.active;
  }
  if (store.active.length === 0) {
    return store.archive;
  }
  return `${store.archive}\n${store.active}`;
}

export function getLogUsage(
  store: LogStore,
  maxBytes: number = LOG_SLOT_MAX_BYTES,
): LogUsage {
  return {
    activeBytes: getUtf8ByteLength(store.active),
    archiveBytes: getUtf8ByteLength(store.archive),
    maxBytesPerSlot: maxBytes,
  };
}
