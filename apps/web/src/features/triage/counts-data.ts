import "server-only";

import type { TriageInboxScope } from "@provena/application";

import { runTriageRead, triageReadRefused } from "./triage-read";
import {
  resolveTriageInboxScope,
  toTriageCountsView,
  type TriageCountsView,
  type TriageRegionData,
} from "./view-model";

export type TriageCountsData = TriageRegionData<TriageCountsView>;

export type TriageCountsFilter = Readonly<{
  companyId: string | null;
  roleId: string | null;
  /** Null takes the T18 default. */
  scope: TriageInboxScope | null;
  search: string | null;
}>;

/** A refused filter names nothing the read can count, so it is `not_found`. */
export async function loadTriageCountsData(
  filter: TriageCountsFilter,
): Promise<TriageCountsData> {
  return runTriageRead("counts", async (database, actor) => {
    const load = (scope: TriageInboxScope) =>
      database.loadTriageCounts({
        actor,
        companyId: filter.companyId,
        roleId: filter.roleId,
        scope,
        search: filter.search,
      });
    let scope = filter.scope ?? "my_roles";
    let result = await load(scope);
    if (
      result.outcome === "loaded" &&
      filter.scope === null &&
      resolveTriageInboxScope(null, result.actorHasAssignedRoles) !== scope
    ) {
      scope = resolveTriageInboxScope(null, result.actorHasAssignedRoles);
      result = await load(scope);
    }
    switch (result.outcome) {
      case "loaded":
        return Object.freeze({
          status: "ready" as const,
          view: toTriageCountsView(result, scope),
        });
      case "invalid_request":
        return Object.freeze({ status: "not_found" as const });
      default:
        return triageReadRefused("counts", result.outcome);
    }
  });
}
