import "server-only";

import { randomBytes } from "node:crypto";

export {
  createBookingSecretCipher,
  isBookingEncryptionKey,
  type BookingCipherKey,
} from "./secret-cipher.ts";

/**
 * A fresh OAuth state and PKCE verifier for one authorization attempt. Web
 * records the verifier with the attempt; whether it is sent is the
 * provider's choice (cal.com's confidential grant refuses one).
 */
export function createBookingOAuthAttempt(): Readonly<{
  state: string;
  verifier: string;
}> {
  return Object.freeze({
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(32).toString("base64url"),
  });
}
