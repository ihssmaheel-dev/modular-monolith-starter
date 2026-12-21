const POLICY_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
] as const;

const VALID_NONCE = /^[a-f0-9]{32}$/;

export function buildDocumentCsp(
  nonce: string,
  apiBaseUrl: string,
  fileUploadOrigin?: string,
): string {
  if (!VALID_NONCE.test(nonce)) {
    throw new Error("Invalid server-generated CSP nonce");
  }

  const apiUrl = apiBaseUrl.startsWith("/") ? undefined : new URL(apiBaseUrl);
  const apiSource = apiUrl?.origin;
  const wsSource = apiUrl
    ? `${apiUrl.protocol === "https:" ? "wss:" : "ws:"}//${apiUrl.host}`
    : undefined;
  const uploadSource = fileUploadOrigin ? new URL(fileUploadOrigin).origin : undefined;
  const connectSources = [
    ...new Set(
      ["'self'", apiSource, wsSource, uploadSource].filter((source): source is string =>
        Boolean(source),
      ),
    ),
  ].join(" ");
  const imgSources = [
    ...new Set(
      ["'self'", "data:", "blob:", uploadSource].filter((source): source is string =>
        Boolean(source),
      ),
    ),
  ].join(" ");

  return [
    ...POLICY_DIRECTIVES,
    `img-src ${imgSources}`,
    `connect-src ${connectSources}`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
  ].join("; ");
}
