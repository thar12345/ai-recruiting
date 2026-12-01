import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

import {
  clientConnectCookie,
  clientConnectCookiePath,
} from "./client-connect-cookie";
import {
  clientConnectTokenSchema,
  hashClientConnectToken,
} from "./client-connect-token.server";

/**
 * The sign-in handle in the consent page path. It has the invite link token's
 * shape, so one schema and one hash serve both capabilities.
 */
export const mcpAuthorizationHandleSchema = clientConnectTokenSchema;
export const hashMcpAuthorizationHandle = hashClientConnectToken;

/**
 * A fresh single-use authorization code: 32 random bytes as 43 base64url
 * characters, and the SHA-256 hex the database stores. The exchange hashes the
 * code the client presents with the same algorithm.
 */
export function createMcpAuthorizationCode(): Readonly<{
  code: string;
  hash: string;
}> {
  const code = randomBytes(32).toString("base64url");
  return {
    code,
    hash: createHash("sha256").update(code, "utf8").digest("hex"),
  };
}

/** The invite link token this browser carries, or null when it carries none. */
export async function readClientConnectInviteToken(): Promise<string | null> {
  const value = (await cookies()).get(clientConnectCookie)?.value;
  const parsed = clientConnectTokenSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The invite is spent or handed to a Member, so the browser forgets it. */
export async function clearClientConnectInviteToken(): Promise<void> {
  (await cookies()).delete({
    name: clientConnectCookie,
    path: clientConnectCookiePath,
  });
}
