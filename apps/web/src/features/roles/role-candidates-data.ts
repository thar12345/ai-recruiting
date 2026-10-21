import "server-only";

import { loadRoleCandidates } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import type { CandidatePipelineState } from "@provena/domain";

import {
  candidatesPageSize,
  toRoleCandidatesView,
  type RoleCandidatesView,
} from "@/features/roles/role-candidates-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

/** PRO-468. One page of the Role's whole candidate pipeline. A refused or
 * failed read is never drawn as an empty list. */
export type RoleCandidatesData =
  | Readonly<{ status: "ready"; view: RoleCandidatesView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadRoleCandidatesData(
  roleId: string,
  state: CandidatePipelineState | null,
  page: number,
): Promise<RoleCandidatesData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    const connection = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    database = connection;
    const read = (requestedPage: number) =>
      loadRoleCandidates(connection, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        limit: candidatesPageSize,
        offset: (requestedPage - 1) * candidatesPageSize,
        roleId,
        state,
      });
    let result = await read(page);
    // A page past the end (a stale link, or a filter that now matches fewer
    // rows) lands on the last page instead of an empty table.
    if (
      result.outcome === "loaded" &&
      result.rows.length === 0 &&
      result.summary.pageCount > 0 &&
      page > result.summary.pageCount
    ) {
      result = await read(result.summary.pageCount);
    }
    if (result.outcome === "invalid_request") {
      return Object.freeze({ status: "unavailable" });
    }
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "not_found" });
    }
    return Object.freeze({
      status: "ready",
      view: toRoleCandidatesView(result.summary, result.rows, state),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
