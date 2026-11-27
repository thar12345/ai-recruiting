import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

/** The private link token: 32 random bytes in base64url. */
export const calcomTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export function hashCalcomToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createCalcomToken(): Readonly<{ token: string; hash: string }> {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashCalcomToken(token) };
}
