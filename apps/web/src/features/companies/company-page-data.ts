import "server-only";

import {
  loadCompanyIdentity,
  loadCompanyPage,
  type CompanyIdentity,
  type CompanySendingDomainSnapshot,
  type CompanySuppressionListEntry,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type CompanyIdentityState =
  | Readonly<{ identity: CompanyIdentity; status: "ready" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export type CompanyOperationsView = Readonly<{
  companyId: string;
  domains: readonly CompanySendingDomainSnapshot[];
  name: string;
  slug: string;
  suppressions: readonly CompanySuppressionListEntry[];
}>;

export type CompanyOperationsState =
  | Readonly<{ status: "ready"; view: CompanyOperationsView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

function actorOptions(actor: Readonly<{ authUserId: string; id: string }>) {
  return Object.freeze({
    runtime: "web" as const,
    suppressionActor: {
      authUserId: actor.authUserId,
      memberId: actor.id,
    },
  });
}

export async function loadCompanyIdentityData(
  slug: string,
): Promise<CompanyIdentityState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadCompanyIdentity>>;

  try {
    database = createDatabase(
      loadWebServerConfig().databaseUrl,
      actorOptions(actor),
    );
    result = await loadCompanyIdentity(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      slug,
    });
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "not_found" });
  }
  return Object.freeze({ identity: result.identity, status: "ready" });
}

/** Preserve the existing B-owned sending/suppression projection as a slot. */
export async function loadCompanyOperationsData(
  slug: string,
): Promise<CompanyOperationsState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(
      loadWebServerConfig().databaseUrl,
      actorOptions(actor),
    );
    const page = await loadCompanyPage(database, slug);
    await database.close();
    if (page === null) return Object.freeze({ status: "not_found" });
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        companyId: page.overview.companyId,
        domains: page.domains,
        name: page.overview.name,
        slug: page.overview.slug,
        suppressions: page.suppressions,
      }),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
