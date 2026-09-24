import {
  isLoopbackHostname,
  parseAbsoluteUrl,
  type Environment,
} from "./base.ts";
import { ConfigValidationError } from "./errors.ts";

export type TriageReplyDrillConfig = Readonly<{
  triageReplyDrill?: Readonly<{ sendId: string; expiresAt: string }>;
}>;

/** Expired configuration stays selected: expiry never restores unrestricted sends. */
export function parseTriageReplyDrill(
  environment: Environment,
  now = Date.now(),
): TriageReplyDrillConfig {
  const sendId = environment.TRIAGE_REPLY_DRILL_SEND_ID;
  const expiresAt = environment.TRIAGE_REPLY_DRILL_EXPIRES_AT;
  const absent = (value: unknown) => value === undefined || value === "";
  if (absent(sendId) && absent(expiresAt)) return Object.freeze({});
  const database = parseAbsoluteUrl(environment.WORKER_DATABASE_URL ?? "");
  const local =
    environment.APP_ENV === "local" &&
    database !== undefined &&
    ["postgres:", "postgresql:"].includes(database.protocol) &&
    isLoopbackHostname(database.hostname);
  if (
    (environment.APP_ENV === "staging" || local) &&
    typeof sendId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      sendId,
    ) &&
    typeof expiresAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(expiresAt) &&
    Number.isFinite(Date.parse(expiresAt)) &&
    new Date(expiresAt).toISOString() === expiresAt &&
    Date.parse(expiresAt) <= now + 30 * 60_000
  ) {
    return Object.freeze({
      triageReplyDrill: Object.freeze({ sendId, expiresAt }),
    });
  }
  throw new ConfigValidationError("triage reply drill", [
    {
      path: "TRIAGE_REPLY_DRILL_SEND_ID/TRIAGE_REPLY_DRILL_EXPIRES_AT",
      message:
        "requires staging or local with a loopback database, one UUID send, and an ISO UTC expiry no more than thirty minutes ahead",
    },
  ]);
}
