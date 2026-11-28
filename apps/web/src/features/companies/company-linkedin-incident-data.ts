import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

/** One unresolved disconnection of a Company LinkedIn sender, as the card renders it. */
export type CompanyLinkedInIncidentCardItem = Readonly<{
  incidentId: string;
  episode: number;
  senderAccountId: string;
  senderFullName: string;
  openedAt: string;
  ownerMemberId: string;
  ownerName: string;
  /** False when the owner lost access: the incident needs a handoff, and the owner is kept. */
  ownerAuthorized: boolean;
  ownerLockVersion: number;
  viewerIsOwner: boolean;
  affectedRoles: readonly Readonly<{
    roleId: string;
    title: string;
    current: boolean;
  }>[];
  affectedRolesTruncated: boolean;
  reconnectRoleId: string | null;
}>;

export type CompanyLinkedInIncidentsView = Readonly<{
  companyId: string;
  companyName: string;
  viewerMemberId: string;
  incidents: readonly CompanyLinkedInIncidentCardItem[];
  incidentsTruncated: boolean;
  eligibleMembers: readonly Readonly<{ id: string; displayName: string }>[];
  eligibleMembersTruncated: boolean;
}>;

export type CompanyLinkedInIncidentsState =
  | Readonly<{ status: "ready"; view: CompanyLinkedInIncidentsView }>
  | Readonly<{ status: "unavailable" }>;

/** The single incident an Outreach tab links to from its sender-unavailable hold. */
export type RoleLinkedInIncidentLinkView = Readonly<{
  senderAccountId: string;
  senderFullName: string;
  companySlug: string;
  incidentCount: number;
}>;

export type RoleLinkedInIncidentState =
  | Readonly<{ status: "ready"; incident: RoleLinkedInIncidentLinkView | null }>
  | Readonly<{ status: "unavailable" }>;

const uuid = z.uuid();

/**
 * Load the Company's unresolved LinkedIn sender incidents on their own handle,
 * so a failing read leaves the rest of the Company page rendering. Any active
 * Member with access to the Company may read them; a refusal now is a
 * revocation in flight and reads as unavailable, never as "no incidents".
 */
export async function loadCompanyLinkedInIncidentsData(
  identity: Readonly<{ companyId: string; name: string }>,
): Promise<CompanyLinkedInIncidentsState> {
  const actor = await requireActiveMember();
  if (!uuid.safeParse(identity.companyId).success)
    return Object.freeze({ status: "unavailable" });
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCompanyLinkedInSenderIncidents(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { companyId: identity.companyId },
    );
    if (result.outcome !== "loaded")
      return Object.freeze({ status: "unavailable" });
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        companyId: identity.companyId,
        companyName: identity.name,
        viewerMemberId: actor.id,
        incidents: Object.freeze(
          result.incidents.map((incident) =>
            Object.freeze({
              incidentId: incident.incidentId,
              episode: incident.episode,
              senderAccountId: incident.senderAccountId,
              senderFullName: incident.senderFullName,
              openedAt: incident.openedAt,
              ownerMemberId: incident.ownerMemberId,
              ownerName: incident.ownerName,
              ownerAuthorized: incident.ownerAuthorized,
              ownerLockVersion: incident.ownerLockVersion,
              viewerIsOwner: incident.viewerIsOwner,
              affectedRoles: Object.freeze(
                incident.affectedRoles.map((role) =>
                  Object.freeze({
                    roleId: role.roleId,
                    title: role.title,
                    current: role.current,
                  }),
                ),
              ),
              affectedRolesTruncated: incident.affectedRolesTruncated,
              reconnectRoleId: incident.reconnectRoleId,
            }),
          ),
        ),
        incidentsTruncated: result.incidentsTruncated,
        eligibleMembers: Object.freeze(
          result.eligibleMembers.map((member) =>
            Object.freeze({ id: member.id, displayName: member.displayName }),
          ),
        ),
        eligibleMembersTruncated: result.eligibleMembersTruncated,
      }),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * Load the open incident for a sender this Role uses, so the Members summary
 * can point a `sender_unavailable` hold at its recovery. Failure is reported
 * as unavailable and the summary then simply offers no link.
 */
export async function loadRoleLinkedInIncidentData(
  roleId: string,
): Promise<RoleLinkedInIncidentState> {
  const actor = await requireActiveMember();
  if (!uuid.safeParse(roleId).success)
    return Object.freeze({ status: "unavailable" });
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadRoleLinkedInSenderIncident(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { roleId },
    );
    if (result.outcome !== "loaded")
      return Object.freeze({ status: "unavailable" });
    const { incident } = result;
    return Object.freeze({
      status: "ready",
      incident:
        incident === null
          ? null
          : Object.freeze({
              senderAccountId: incident.senderAccountId,
              senderFullName: incident.senderFullName,
              companySlug: incident.companySlug,
              incidentCount: result.incidentCount,
            }),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
