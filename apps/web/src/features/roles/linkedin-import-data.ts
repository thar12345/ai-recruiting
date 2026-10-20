import "server-only";

import {
  loadLinkedInImports,
  loadLinkedInImportStatus,
  type LinkedInImportStatusView,
  type LinkedInImportView,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export type LinkedInImportsData =
  | Readonly<{
      imports: readonly LinkedInImportView[];
      status: "ready";
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export type LinkedInImportStatusData =
  | Readonly<{
      active: LinkedInImportStatusView | null;
      status: "ready";
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/** The Role's recent LinkedIn imports with every URL's outcome. A failed read
 * is `unavailable`, never an empty list. */
export async function loadLinkedInImportsData(
  roleId: string,
): Promise<LinkedInImportsData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadLinkedInImports(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.ok) {
      return Object.freeze({
        imports: result.imports,
        status: "ready" as const,
      });
    }
    return Object.freeze({
      status:
        result.error.code === "not_found"
          ? ("not_found" as const)
          : ("unavailable" as const),
    });
  } catch {
    return Object.freeze({ status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** The one import in flight, if any, for the Sourcing tab's status poller. */
export async function loadLinkedInImportStatusData(
  roleId: string,
): Promise<LinkedInImportStatusData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadLinkedInImportStatus(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.ok) {
      return Object.freeze({ active: result.active, status: "ready" as const });
    }
    return Object.freeze({
      status:
        result.error.code === "not_found"
          ? ("not_found" as const)
          : ("unavailable" as const),
    });
  } catch {
    return Object.freeze({ status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
