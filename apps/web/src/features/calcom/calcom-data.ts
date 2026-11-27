import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import { loadCalcomWebRuntime } from "./calcom-runtime.server";
import { calcomTokenSchema, hashCalcomToken } from "./calcom-token.server";
import type {
  CalcomConnectionsData,
  PublicCalcomInvitationData,
} from "./calcom-view";

export async function loadCalcomConnectionsData(
  companyId: string,
): Promise<CalcomConnectionsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(companyId).success) return { status: "not_found" };
  if (loadCalcomWebRuntime() === null) return { status: "not_configured" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCalcomConnections(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      companyId,
    );
    return result.outcome === "loaded"
      ? { status: "ready", view: result }
      : { status: "not_found" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** The private link is the capability; nothing here reads a Member session. */
export async function loadPublicCalcomInvitationData(
  token: string,
): Promise<PublicCalcomInvitationData> {
  const parsed = calcomTokenSchema.safeParse(token);
  const runtime = loadCalcomWebRuntime();
  if (!parsed.success || runtime === null) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCalcomInvitation(
      hashCalcomToken(parsed.data),
    );
    return result.outcome === "loaded"
      ? {
          status: "ready",
          view: result,
          oauthAvailable: runtime.oauth !== null,
        }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export type RoleCalcomBookingsData =
  | Readonly<{
      status: "ready";
      byCandidacy: Readonly<
        Record<string, Readonly<{ startAt: string; cancelled: boolean }>>
      >;
    }>
  | Readonly<{ status: "unavailable" }>;

/** Each candidacy's latest kept booking on the Role, for the stages table. */
export async function loadRoleCalcomBookingsData(
  roleId: string,
): Promise<RoleCalcomBookingsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(roleId).success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadRoleCalcomBookings(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      roleId,
    );
    if (result.outcome !== "loaded") return { status: "unavailable" };
    return {
      status: "ready",
      byCandidacy: Object.fromEntries(
        result.bookings
          .filter((booking) => booking.status !== "rejected")
          .map((booking) => [
            booking.candidacyId,
            {
              startAt: booking.startAt,
              cancelled: booking.status === "cancelled",
            },
          ]),
      ),
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export type CalcomAmbiguousBookingsData =
  | Readonly<{
      status: "ready";
      bookings: Extract<
        import("@provena/application").CalcomAmbiguousBookings,
        { outcome: "loaded" }
      >["bookings"];
    }>
  | Readonly<{ status: "unavailable" }>;

export async function loadCalcomAmbiguousBookingsData(
  companyId: string,
): Promise<CalcomAmbiguousBookingsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(companyId).success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadCalcomAmbiguousBookings(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      companyId,
    );
    return result.outcome === "loaded"
      ? { status: "ready", bookings: result.bookings }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
