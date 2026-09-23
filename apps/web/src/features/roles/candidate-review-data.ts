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
import type { CandidateReviewQuery } from "@/features/roles/scoped-review-query";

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
  queryOrRunId: CandidateReviewQuery | string,
  legacyResultId?: string | null,
): Promise<CandidateReviewData> {
  const query: CandidateReviewQuery =
    typeof queryOrRunId === "string"
      ? Object.freeze({
          runId: queryOrRunId,
          pass: "pending" as const,
          candidateId: legacyResultId ?? null,
          afterResultId: null,
        })
      : queryOrRunId;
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
      runId: query.runId,
      resultId: query.candidateId,
      pass: query.pass,
      afterResultId: query.afterResultId,
    };
    const queue = await loadCandidateReviewQueue(database, command);
    const selected =
      queue.outcome === "loaded"
        ? queue.queue.selectedResultId
        : queue.outcome === "selected_not_reviewable" ||
            queue.outcome === "no_pending_candidates" ||
            queue.outcome === "pass_exhausted"
          ? query.candidateId
          : null;
    let detail: CandidateReviewData["detail"] = null;
    if (selected !== null) {
      try {
        detail = await loadCandidateReviewDetail(database, {
          actorAuthUserId: command.actorAuthUserId,
          actorMemberId: command.actorMemberId,
          roleId: command.roleId,
          runId: command.runId,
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
