import { z } from "zod";

import type {
  MailboxOAuthFailureReason,
  MailboxOAuthSession,
  MailboxOAuthStatus,
} from "@provena/application";

export const oauthSessionIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/u);

const authorizationUrlSchema = z
  .string()
  .max(8192)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.origin === "https://accounts.google.com" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === "" &&
      ["/o/oauth2/auth", "/o/oauth2/v2/auth"].includes(url.pathname)
    );
  });

const sessionSchema = z.object({
  auth_url: authorizationUrlSchema,
  expires_at: z.iso.datetime({ offset: true }),
  session_id: oauthSessionIdSchema,
});

const statusSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("expired") }),
  z.object({ email: z.email().max(320), status: z.literal("success") }),
  z.object({ error: z.string().min(1).max(200), status: z.literal("error") }),
]);

export function parseOAuthSession(
  value: unknown,
  now: number,
): MailboxOAuthSession {
  const parsed = sessionSchema.safeParse(value);
  if (!parsed.success) throw new Error("oauth_response_malformed");
  const expiresAt = new Date(parsed.data.expires_at);
  if (expiresAt.getTime() <= now) throw new Error("oauth_response_malformed");
  return Object.freeze({
    authorizationUrl: parsed.data.auth_url,
    expiresAt,
    sessionId: parsed.data.session_id,
  });
}

function failureReason(value: string): MailboxOAuthFailureReason {
  switch (value) {
    case "access_denied":
    case "account_exists":
    case "expired":
      return value;
    case "server_error":
      return "provider_error";
    default:
      return "unknown";
  }
}

export function parseOAuthStatus(value: unknown): MailboxOAuthStatus {
  const parsed = statusSchema.safeParse(value);
  if (!parsed.success) throw new Error("oauth_response_malformed");
  const status = parsed.data;
  switch (status.status) {
    case "success":
      return Object.freeze({ email: status.email, status: "connected" });
    case "error":
      return Object.freeze({
        reason: failureReason(status.error),
        status: "failed",
      });
    default:
      return Object.freeze({ status: status.status });
  }
}

export async function readOAuthJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  if (response.body === null) throw new Error("oauth_response_malformed");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  let consumed = false;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16_384) throw new Error("oauth_response_malformed");
      text += decoder.decode(chunk.value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    consumed = true;
    return value;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!consumed) cancel();
    reader.releaseLock();
  }
}
