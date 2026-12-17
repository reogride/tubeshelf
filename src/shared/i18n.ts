import koMessages from "../../public/_locales/ko/messages.json";
import type { DomainError } from "../domain";
import { getExtensionUiLanguage, getLocalizedMessage } from "./runtime/webext";

export type I18nKey = keyof typeof koMessages;
export type I18nSubstitutions = string | number | readonly (string | number)[];

function normalizeSubstitutions(substitutions?: I18nSubstitutions): string[] {
  if (substitutions === undefined) {
    return [];
  }
  if (Array.isArray(substitutions)) {
    return substitutions.map((item) => String(item));
  }
  return [String(substitutions)];
}

function formatFallbackTemplate(
  template: string,
  substitutions: readonly string[],
): string {
  return template.replace(/\$(\d+|\$)/g, (_match, token: string) => {
    if (token === "$") {
      return "$";
    }
    const index = Number.parseInt(token, 10) - 1;
    return index >= 0 && index < substitutions.length
      ? (substitutions[index] ?? "")
      : "";
  });
}

/**
 * Resolves a localized string via extension `i18n.getMessage` with Korean fallback for non-extension environments.
 */
export function t(key: I18nKey, substitutions?: I18nSubstitutions): string {
  const normalized = normalizeSubstitutions(substitutions);
  const localized = getLocalizedMessage(key, normalized);
  if (localized !== null) {
    return localized;
  }

  return formatFallbackTemplate(koMessages[key].message, normalized);
}

/**
 * Returns the active extension UI locale code, defaulting to `"ko"` outside the extension runtime.
 */
export function getUiLanguage(): string {
  return getExtensionUiLanguage() ?? "ko";
}

/**
 * Translates structured domain errors exhaustively into localized UI messages.
 */
export function localizeDomainError(error: DomainError): string {
  switch (error.code) {
    case "CATEGORY_NAME_EMPTY":
      return t("errCategoryNameEmpty");
    case "INVALID_CATEGORY_COLOR":
      return t("errInvalidCategoryColor");
    case "CATEGORY_NOT_FOUND":
      return t("errCategoryNotFound");
    case "CHANNEL_NOT_FOUND":
      return t("errChannelNotFound");
    case "INVALID_CHANNEL_ID":
      return t("errInvalidChannelId");
    case "MALFORMED_JSON":
      return t("errBackupMalformedJson", error.detail);
    case "UNSUPPORTED_SCHEMA_VERSION":
      return t("errBackupUnsupportedSchema", error.expectedVersion);
    case "INVALID_SCHEMA":
      return t("errBackupInvalidSchema");
    default: {
      const _exhaustive: never = error;
      return _exhaustive;
    }
  }
}

/**
 * Returns non-empty pre-localized error text or falls back to a localized default message.
 */
export function localizeError(
  rawError: string | undefined | null,
  fallbackKey: I18nKey,
): string {
  const trimmed = rawError?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : t(fallbackKey);
}
