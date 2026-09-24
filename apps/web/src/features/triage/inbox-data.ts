import "server-only";

import {
  triageInboxPageLimit,
  type TriageInboxCursor,
  type TriageInboxScope,
} from "@provena/application";
import type { TriageInboxTab } from "@provena/domain";

import { runTriageRead, triageReadRefused } from "./triage-read";
import { triageInboxSnippet } from "./message-body-data";
import {
  resolveTriageInboxScope,
  toTriageInboxView,
  type TriageInboxView,
  type TriageRegionData,
} from "./view-model";

export type TriageInboxData = TriageRegionData<TriageInboxView>;

export type TriageInboxQuery = Readonly<{
  companyId: string | null;
  cursor: TriageInboxCursor | null;
  includeClosed: boolean;
  roleId: string | null;
  /** Null takes the T18 default. */
  scope: TriageInboxScope | null;
  search: string | null;
  tab: TriageInboxTab;
}>;

/** A refused filter or cursor names no list, so it is `not_found`. */
export async function loadTriageInboxData(
  query: TriageInboxQuery,
): Promise<TriageInboxData> {
  return runTriageRead("inbox", async (database, actor) => {
    const load = (scope: TriageInboxScope) =>
      database.loadTriageInbox({
        actor,
        companyId: query.companyId,
        cursor: query.cursor,
        includeClosed: query.includeClosed,
        limit: triageInboxPageLimit,
        roleId: query.roleId,
        scope,
        search: query.search,
        tab: query.tab,
      });
    let scope = query.scope ?? "my_roles";
    let result = await load(scope);
    if (
      result.outcome === "loaded" &&
      query.scope === null &&
      resolveTriageInboxScope(null, result.actorHasAssignedRoles) !== scope
    ) {
      scope = resolveTriageInboxScope(null, result.actorHasAssignedRoles);
      result = await load(scope);
    }
    switch (result.outcome) {
      case "loaded":
        return Object.freeze({
          status: "ready" as const,
          view: toTriageInboxView(
            {
              ...result,
              rows: result.rows.map((row) => ({
                ...row,
                snippet: triageInboxSnippet(
                  row.snippet,
                  row.latestMessageDirection,
                ),
              })),
            },
            {
              cursor: query.cursor,
              includeClosed: query.includeClosed,
              scope,
              search: query.search,
              tab: query.tab,
            },
          ),
        });
      case "invalid_request":
        return Object.freeze({ status: "not_found" as const });
      default:
        return triageReadRefused("inbox", result.outcome);
    }
  });
}
