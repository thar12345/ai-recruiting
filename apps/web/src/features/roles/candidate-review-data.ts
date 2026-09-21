import "server-only";

import {
  loadCandidateReviewDetail,
  loadCandidateReviewQueue,
} from "@provena/application";
import type {
  CandidateReviewDetailOutcome,
  CandidateReviewQueueOutcome,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

export type CandidateReviewData =
  | Readonly<{
      queue: CandidateReviewQueueOutcome;
      detail:
        | CandidateReviewDetailOutcome
        | Readonly<{ outcome: "unavailable" }>
        | null;
    }>
  | Readonly<{ queue: { outcome: "unavailable" }; detail: null }>;
export async function loadCandidateReviewData(
  roleId: string,
  runId: string,
  resultId: string | null,
): Promise<CandidateReviewData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const command = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      runId,
      resultId,
    };
    const queue = await loadCandidateReviewQueue(database, command);
    const selected =
      queue.outcome === "loaded"
        ? queue.queue.selectedResultId
        : queue.outcome === "selected_not_reviewable" ||
            queue.outcome === "no_pending_candidates"
          ? resultId
          : null;
    let detail: CandidateReviewData["detail"] = null;
    if (selected !== null) {
      try {
        detail = await loadCandidateReviewDetail(database, {
          ...command,
          resultId: selected,
        });
      } catch {
        detail = Object.freeze({ outcome: "unavailable" as const });
      }
    }
    await database.close();
    return Object.freeze({ queue, detail });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({
      queue: { outcome: "unavailable" as const },
      detail: null,
    });
  }
}
