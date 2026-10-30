import "server-only";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import {
  loadRoleBrainApproval,
  loadRoleIdentity,
  loadRoleOutreachSetup,
  type RoleIdentity,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  projectRoleReadiness,
  type RoleLifecycleStatus,
  type RoleReadinessProjection,
} from "@provena/domain";
import { redirect } from "next/navigation";
import { cache } from "react";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleWorkspaceView = Readonly<{
  companyId: string;
  companyName: string;
  companySlug: string;
  readiness: RoleReadinessProjection;
  setup: RoleIdentity["setup"];
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleWorkspaceDataState =
  | Readonly<{ status: "ready"; view: RoleWorkspaceView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

const unavailable = Object.freeze({ availability: "unavailable" as const });
/**
 * Resolve a persisted Role identity without leaking the database record.
 * Memoised per request on the Role id: the Role layout and every tab page ask
 * for the same view, and the reads below run once for all of them.
 */
export const loadRoleWorkspaceData = cache(async function loadRoleWorkspaceData(
  roleId: string,
): Promise<RoleWorkspaceDataState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadRoleIdentity>>;
  let brainApproval: Awaited<ReturnType<typeof loadRoleBrainApproval>>;
  let sending: Awaited<ReturnType<typeof loadRoleOutreachSetup>> | null;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
      suppressionActor: {
        authUserId: actor.authUserId,
        memberId: actor.id,
      },
    });
    const session = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    };
    [result, brainApproval, sending] = await Promise.all([
      loadRoleIdentity(database, session),
      loadRoleBrainApproval(database, session),
      // Sending failures leave this prerequisite unavailable without hiding
      // the Role's identity, intake details or Brain approval.
      loadRoleOutreachSetup(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        roleId,
        new Date(),
        () => null,
      ).catch(() => null),
    ]);
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "not_found" });
  }
  if (!brainApproval.ok) {
    if (brainApproval.error.kind === "forbidden") redirect("/not-authorized");
  }

  const readiness = projectRoleReadiness({
    brainApproval: brainApproval.ok
      ? {
          availability: "available",
          currentVersionId: brainApproval.approval.currentVersionId,
          latestApprovedVersionId:
            brainApproval.approval.latestApprovedVersionId,
        }
      : unavailable,
    jobDescription: {
      availability: "available",
      met: result.identity.setup.jobDescription !== null,
    },
    slackChannel: {
      availability: "available",
      met: result.identity.setup.slackChannelConfigured,
    },
    warmedInbox: sending?.ok
      ? {
          availability: "available",
          met: sending.setup.inboxes.some((inbox) => inbox.sendable),
        }
      : unavailable,
  });

  return Object.freeze({
    status: "ready",
    view: Object.freeze({
      companyId: result.identity.company.companyId,
      companyName: result.identity.company.name,
      companySlug: result.identity.company.slug,
      readiness,
      setup: result.identity.setup,
      roleId: result.identity.roleId,
      status: result.identity.status,
      title: result.identity.title,
    }),
  });
});
