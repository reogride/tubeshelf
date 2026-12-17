import type { ActiveLogLevel, LogStore } from "../domain";
import { sendRuntimeMessage } from "./messaging";

export interface Logger {
  error(message: string, context?: Record<string, unknown>): Promise<void>;
  warn(message: string, context?: Record<string, unknown>): Promise<void>;
  info(message: string, context?: Record<string, unknown>): Promise<void>;
  debug(message: string, context?: Record<string, unknown>): Promise<void>;
  trace(message: string, context?: Record<string, unknown>): Promise<void>;
}

export interface LogSnapshot {
  store: LogStore;
  text: string;
  activeBytes: number;
  archiveBytes: number;
  maxBytesPerSlot: number;
}

export function createLogger(moduleName: string): Logger {
  const write = async (
    level: ActiveLogLevel,
    message: string,
    context?: Record<string, unknown>,
  ): Promise<void> => {
    try {
      await sendRuntimeMessage({
        type: "TUBESHELF_APPEND_LOG",
        level,
        module: moduleName,
        message,
        context,
        timestampIso: new Date().toISOString(),
      });
    } catch {
      // Never throw on logging failure from content/popup contexts
    }
  };

  return {
    error: (message, context) => write("ERROR", message, context),
    warn: (message, context) => write("WARN", message, context),
    info: (message, context) => write("INFO", message, context),
    debug: (message, context) => write("DEBUG", message, context),
    trace: (message, context) => write("TRACE", message, context),
  };
}
