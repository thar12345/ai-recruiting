import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export const clientMailboxTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/u);

export function hashClientMailboxToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createClientMailboxToken(): Readonly<{
  token: string;
  hash: string;
}> {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashClientMailboxToken(token) };
}
