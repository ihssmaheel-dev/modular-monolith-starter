const MAX_ERROR_CAUSE_DEPTH = 5;

function readPostgresErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_ERROR_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null) return undefined;
    const record = current as { code?: unknown; cause?: unknown };
    if (typeof record.code === "string" && record.code.length > 0) {
      return record.code;
    }
    if (!record.cause || record.cause === current) return undefined;
    current = record.cause;
  }
  return undefined;
}

export function isPostgresUniqueViolation(error: unknown): boolean {
  return readPostgresErrorCode(error) === "23505";
}

export function databaseErrorMetadata(error: unknown): {
  errorName: string;
  errorCode?: string;
} {
  if (!(error instanceof Error)) return { errorName: "UnknownDatabaseError" };
  const code = readPostgresErrorCode(error);
  return {
    errorName: error.name,
    ...(code ? { errorCode: code } : {}),
  };
}
