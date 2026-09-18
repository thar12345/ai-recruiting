import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadRolesDashboard,
  type RoleDashboardRow,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { unstable_rethrow } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

import type {
  TriageFilterCompanyOption,
  TriageFilterOptionsData,
} from "./components/triage-page-props";

/**
 * The Company and Role combobox, from the Roles register (decision 3). Only the
 * Active filter is read, which includes paused Roles: a Draft Role has sent
 * nothing, so it can hold no reply, and archived Roles are accepted as absent.
 */
export function toTriageFilterOptions(
  rows: readonly Pick<
    RoleDashboardRow,
    "assignee" | "company" | "roleId" | "title"
  >[],
  actorMemberId: string,
): readonly TriageFilterCompanyOption[] {
  const companies = new Map<
    string,
    {
      companyId: string;
      companyName: string;
      roles: TriageFilterCompanyOption["roles"][number][];
    }
  >();
  for (const row of rows) {
    let company = companies.get(row.company.companyId);
    if (company === undefined) {
      company = {
        companyId: row.company.companyId,
        companyName: row.company.name,
        roles: [],
      };
      companies.set(row.company.companyId, company);
    }
    company.roles.push(
      Object.freeze({
        assignedToActor: row.assignee?.memberId === actorMemberId,
        roleId: row.roleId,
        roleTitle: row.title,
      }),
    );
  }
  const byName = (left: string, right: string) =>
    left.localeCompare(right, "en", { sensitivity: "base" });
  return Object.freeze(
    [...companies.values()]
      .sort((left, right) => byName(left.companyName, right.companyName))
      .map((company) =>
        Object.freeze({
          ...company,
          roles: Object.freeze(
            company.roles.sort((left, right) =>
              byName(left.roleTitle, right.roleTitle),
            ),
          ),
        }),
      ),
  );
}

function unavailable(
  failureStage: string,
  detail: Readonly<Record<string, string>>,
): TriageFilterOptionsData {
  const correlationId = randomUUID();
  webLogger.error(
    {
      correlation_id: correlationId,
      failure_stage: failureStage,
      operation: "filter_options",
      ...detail,
    },
    "triage_read_failed",
  );
  return Object.freeze({ correlationId, status: "unavailable" });
}

/** Never throws: a Member-guard redirect is rethrown as control flow. */
export async function loadTriageFilterOptionsData(): Promise<TriageFilterOptionsData> {
  let database: Database | undefined;
  let failureStage: "actor" | "configuration" | "read" = "actor";
  try {
    const member = await requireActiveMember();
    failureStage = "configuration";
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    failureStage = "read";
    const result = await loadRolesDashboard(database, {
      actorAuthUserId: member.authUserId,
      actorMemberId: member.id,
      asOf: new Date(),
      filter: "active",
    });
    if (!result.ok) {
      return unavailable(failureStage, { outcome: result.error.code });
    }
    return Object.freeze({
      companies: toTriageFilterOptions(result.rows, member.id),
      status: "ready",
    });
  } catch (error) {
    unstable_rethrow(error);
    return unavailable(failureStage, {});
  } finally {
    await database?.close().catch(() => undefined);
  }
}
