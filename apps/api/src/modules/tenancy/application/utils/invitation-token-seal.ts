import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { err, ok, type Result } from "neverthrow";
import { env } from "../../../../config/env";

const SEAL_PREFIX = "enc.v1.";
const IV_BYTES = 12;

function sealKey(): Buffer {
  return createHash("sha256").update(`invitation-token-seal:${env.JWT_SECRET}`).digest();
}

export function sealInvitationToken(token: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", sealKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SEAL_PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function unsealInvitationToken(
  sealed: string,
): Result<string, { type: "INVALID_SEALED_TOKEN" }> {
  if (!sealed.startsWith(SEAL_PREFIX)) {
    return err({ type: "INVALID_SEALED_TOKEN" });
  }
  const parts = sealed.slice(SEAL_PREFIX.length).split(".");
  if (parts.length !== 3) {
    return err({ type: "INVALID_SEALED_TOKEN" });
  }
  try {
    const [ivB64, tagB64, dataB64] = parts as [string, string, string];
    const decipher = createDecipheriv("aes-256-gcm", sealKey(), Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return ok(
      Buffer.concat([
        decipher.update(Buffer.from(dataB64, "base64url")),
        decipher.final(),
      ]).toString("utf8"),
    );
  } catch {
    return err({ type: "INVALID_SEALED_TOKEN" });
  }
}
