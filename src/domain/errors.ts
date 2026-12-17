export type DomainError =
  | { code: "CATEGORY_NAME_EMPTY"; message: string }
  | { code: "INVALID_CATEGORY_COLOR"; message: string }
  | { code: "CATEGORY_NOT_FOUND"; message: string }
  | { code: "CHANNEL_NOT_FOUND"; message: string }
  | { code: "INVALID_CHANNEL_ID"; message: string }
  | { code: "MALFORMED_JSON"; detail: string; message: string }
  | {
      code: "UNSUPPORTED_SCHEMA_VERSION";
      expectedVersion: number;
      message: string;
    }
  | { code: "INVALID_SCHEMA"; detail: string; message: string };

export type DomainErrorCode = DomainError["code"];

export function createCategoryNameEmptyError(): DomainError {
  return {
    code: "CATEGORY_NAME_EMPTY",
    message: "Category name must not be empty",
  };
}

export function createInvalidCategoryColorError(): DomainError {
  return {
    code: "INVALID_CATEGORY_COLOR",
    message: "Invalid category color",
  };
}

export function createCategoryNotFoundError(): DomainError {
  return {
    code: "CATEGORY_NOT_FOUND",
    message: "Category not found",
  };
}

export function createChannelNotFoundError(): DomainError {
  return {
    code: "CHANNEL_NOT_FOUND",
    message: "Channel not found",
  };
}

export function createInvalidChannelIdError(): DomainError {
  return {
    code: "INVALID_CHANNEL_ID",
    message: "Invalid channel ID",
  };
}

export function createMalformedJsonError(detail: string): DomainError {
  return {
    code: "MALFORMED_JSON",
    detail,
    message: `Malformed JSON: ${detail}`,
  };
}

export function createUnsupportedSchemaVersionError(
  expectedVersion: number,
): DomainError {
  return {
    code: "UNSUPPORTED_SCHEMA_VERSION",
    expectedVersion,
    message: `Unsupported schemaVersion: expected ${expectedVersion}`,
  };
}

export function createInvalidSchemaError(detail: string): DomainError {
  return {
    code: "INVALID_SCHEMA",
    detail,
    message: detail,
  };
}
