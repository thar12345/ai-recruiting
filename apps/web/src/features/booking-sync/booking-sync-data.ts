import "server-only";

import type { AmbiguousMeetingBookings } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import type { BookingProvider } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import {
  loadBookingWebRuntimes,
  offeredBookingProviders,
} from "./booking-runtime.server";
import { bookingTokenSchema, hashBookingToken } from "./booking-token.server";
import type {
  BookingConnectionsData,
  PublicBookingInvitationData,
} from "./booking-sync-view";

export async function loadBookingConnectionsData(
  companyId: string,
): Promise<BookingConnectionsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(companyId).success) return { status: "not_found" };
  if (offeredBookingProviders(loadBookingWebRuntimes()).length === 0)
    return { status: "not_configured" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadBookingConnections(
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
export async function loadPublicBookingInvitationData(
  token: string,
): Promise<PublicBookingInvitationData> {
  const parsed = bookingTokenSchema.safeParse(token);
  const providers = offeredBookingProviders(loadBookingWebRuntimes()).map(
    (runtime) => ({
      provider: runtime.provider,
      oauth: runtime.oauth !== null,
      apiKey: runtime.apiKey,
    }),
  );
  if (!parsed.success || providers.length === 0)
    return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const tokenHash = hashBookingToken(parsed.data);
    const result = await database.loadBookingInvitation(tokenHash);
    if (result.outcome !== "loaded") return { status: "unavailable" };
    // Only a link that can still connect needs the admin-block hint, and a
    // failed read drops the hint rather than the page.
    const oauthAbandonedProvider =
      result.status === "pending" || result.status === "failed"
        ? await database.loadAbandonedBookingOAuth(tokenHash).catch(() => null)
        : null;
    return { status: "ready", view: result, providers, oauthAbandonedProvider };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export type RoleMeetingBookingsData =
  | Readonly<{
      status: "ready";
      byCandidacy: Readonly<
        Record<
          string,
          Readonly<{
            provider: BookingProvider;
            startAt: string;
            cancelled: boolean;
          }>
        >
      >;
    }>
  | Readonly<{ status: "unavailable" }>;

/** Each candidacy's latest kept booking on the Role, for the stages table. */
export async function loadRoleMeetingBookingsData(
  roleId: string,
): Promise<RoleMeetingBookingsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(roleId).success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadRoleMeetingBookings(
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
              provider: booking.provider,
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

export type AmbiguousMeetingBookingsData =
  | Readonly<{
      status: "ready";
      bookings: Extract<
        AmbiguousMeetingBookings,
        { outcome: "loaded" }
      >["bookings"];
    }>
  | Readonly<{ status: "unavailable" }>;

export async function loadAmbiguousMeetingBookingsData(
  companyId: string,
): Promise<AmbiguousMeetingBookingsData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(companyId).success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadAmbiguousMeetingBookings(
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
