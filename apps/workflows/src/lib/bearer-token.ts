import { createHash, timingSafeEqual } from "node:crypto";

const bearerPrefix = "Bearer ";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Compare a presented `Authorization: Bearer` token with the expected one in
 * constant time. Both sides are hashed first so the comparison runs over equal
 * lengths and the presented token's length is not observable either.
 */
export function bearerTokenMatches(
  authorization: string | null,
  expectedToken: string,
): boolean {
  if (authorization === null || !authorization.startsWith(bearerPrefix)) {
    return false;
  }
  const presentedToken = authorization.slice(bearerPrefix.length);
  return timingSafeEqual(digest(expectedToken), digest(presentedToken));
}
