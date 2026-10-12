import "server-only";

import { loadRoleCandidateStages } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  toCandidateStagesView,
  type CandidateStagesView,
} from "@/features/roles/candidate-stages-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

/** PRO-349. The Role's candidates at or past the introduction. A refused or
 * failed read is never drawn as an empty list. */
export type CandidateStagesData =
  | Readonly<{ status: "ready"; view: CandidateStagesView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadCandidateStagesData(
  roleId: string,
): Promise<CandidateStagesData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadRoleCandidateStages(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "not_found" });
    }
    return Object.freeze({
      status: "ready",
      view: toCandidateStagesView(result.candidacies),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
