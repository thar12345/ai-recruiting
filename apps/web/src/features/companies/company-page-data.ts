import "server-only";

import {
  loadCompanyPage,
  type CompanySendingDomainSnapshot,
} from "@provena/application";
import { webServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import type { CompanySuppressionRecord } from "@provena/domain";

import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * The Company page's stored half.
 *
 * A Company that does not resolve is `not_found` rather than an error, because
 * the slug is operator input and an archived client is a missing page. A
 * database that cannot answer is `unavailable`, because a momentarily
 * unreadable Company is not a deleted one.
 */

export type CompanyPageView = Readonly<{
  companyId: string;
  domains: readonly CompanySendingDomainSnapshot[];
  name: string;
  slug: string;
  suppressions: readonly CompanySuppressionRecord[];
}>;

export type CompanyPageState =
  | Readonly<{ status: "ready"; view: CompanyPageView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadCompanyPageData(
  slug: string,
): Promise<CompanyPageState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(webServerConfig.databaseUrl, {
      runtime: "web",
      suppressionActor: { authUserId: actor.authUserId, memberId: actor.id },
    });

    const page = await loadCompanyPage(database, slug);
    if (page === null) {
      await database.close();
      return Object.freeze({ status: "not_found" });
    }

    const suppressions = await database.findActiveCompanySuppressions({
      companyId: page.overview.companyId,
      identifiers: [],
      personId: null,
    });
    await database.close();

    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        companyId: page.overview.companyId,
        domains: page.domains,
        name: page.overview.name,
        slug: page.overview.slug,
        suppressions,
      }),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
