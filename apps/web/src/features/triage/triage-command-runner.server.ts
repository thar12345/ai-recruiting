import "server-only";

import { randomUUID } from "node:crypto";

import {
  LinkedInControlInventoryIncompleteError,
  type TriageActor,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { refresh, revalidatePath } from "next/cache";

import type { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

/**
 * What every Triage Server Action module shares: the refusal shapes, the
 * refresh after a write, and the one way a command reaches the database. It
 * is not a `"use server"` module, so nothing here is callable from a browser.
 */

export type TriageOperation =
  | "annotate"
  | "classify_again"
  | "close_not_interested"
  | "decline"
  | "discard_reply_draft"
  | "dismiss_unmatched"
  | "resolve_linkedin_review"
  | "review_historical_reply"
  | "link_unmatched"
  | "load_card_preview"
  | "load_note_draft"
  | "load_reply_draft"
  | "open"
  | "relabel"
  | "request_note_draft"
  | "request_reply_draft"
  | "search_unmatched"
  | "send_linkedin_reply"
  | "send_reply"
  | "submit"
  | "withdraw_submission"
  | "retry_submission_delivery"
  | "record_submission_correction"
  | "tag";

export const notEnabled = Object.freeze({
  code: "not_enabled",
  status: "error",
} as const);

export function refused<Code extends string>(
  code: Code,
): Readonly<{ code: Code; status: "error" }> {
  return Object.freeze({ code, status: "error" as const });
}

export const stale = Object.freeze({ status: "stale" } as const);

/** The row, tab counts and the shell's badge all read the thread again. */
export function refreshTriage(): void {
  revalidatePath("/triage");
  refresh();
}

/**
 * Runs one command against a web database handle. A thrown error is logged
 * with the correlation id and the operation only, never the input, and the
 * screen is told only that it did not save.
 */
export async function runTriageCommand<State>(
  member: Awaited<ReturnType<typeof requireActiveMember>>,
  operation: TriageOperation,
  command: (
    database: Database,
    actor: TriageActor,
    correlationId: string,
  ) => Promise<State>,
  onThrow: State,
  onLinkedInControlIncomplete: State = onThrow,
): Promise<State> {
  const correlationId = randomUUID();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await command(
      database,
      { actorAuthUserId: member.authUserId, actorMemberId: member.id },
      correlationId,
    );
  } catch (error) {
    webLogger.error(
      { correlation_id: correlationId, operation },
      "triage_command_failed",
    );
    return error instanceof LinkedInControlInventoryIncompleteError
      ? onLinkedInControlIncomplete
      : onThrow;
  } finally {
    await database?.close().catch(() => undefined);
  }
}
