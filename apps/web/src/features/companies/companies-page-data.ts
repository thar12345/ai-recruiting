import "server-only";

import {
  searchActiveRoleCompanies,
  type RoleCompanyOption,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type CompaniesPageState =
  | Readonly<{
      companies: readonly RoleCompanyOption[];
      status: "ready";
    }>
  | Readonly<{ status: "unavailable" }>;

/** Load the active, persisted Companies that can be opened from the register. */
export async function loadCompaniesPageData(): Promise<CompaniesPageState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof searchActiveRoleCompanies>>;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      suppressionActor: {
        authUserId: actor.authUserId,
        memberId: actor.id,
      },
    });
    result = await searchActiveRoleCompanies(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      query: "",
    });
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok) redirect("/not-authorized");
  return Object.freeze({
    companies: result.companies,
    status: "ready",
  });
}
