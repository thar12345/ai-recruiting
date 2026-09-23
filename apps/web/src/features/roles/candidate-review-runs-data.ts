import "server-only";

import { loadUnfinishedCandidateReviewRuns } from "@provena/application";
import type { LoadUnfinishedCandidateReviewRunsOutcome } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { requireActiveMember } from "@/lib/auth/require-member";

export type CandidateReviewRunsData =
  | Readonly<{
      status: "ready";
      result: LoadUnfinishedCandidateReviewRunsOutcome;
    }>
  | Readonly<{ status: "unavailable" }>;

export async function loadCandidateReviewRunsData(
  roleId: string,
  beforeRunNumber: number | null,
): Promise<CandidateReviewRunsData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadUnfinishedCandidateReviewRuns(database, {
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId,
      beforeRunNumber,
      limit: 10,
    });
    await database.close();
    return Object.freeze({ status: "ready" as const, result });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" as const });
  }
}
