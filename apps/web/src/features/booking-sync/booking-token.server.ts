import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

/** The private link token: 32 random bytes in base64url. */
export const bookingTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export function hashBookingToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createBookingToken(): Readonly<{
  token: string;
  hash: string;
}> {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashBookingToken(token) };
}
