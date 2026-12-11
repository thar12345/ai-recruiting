"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { sharedBookingLinkPath } from "./booking-oauth-return";
import {
  loadBookingWebRuntimes,
  offeredBookingProviders,
} from "./booking-runtime.server";
import { createBookingToken } from "./booking-token.server";
import type {
  BookingDisconnectState,
  BookingInviteState,
  MeetingBookingResolveState,
} from "./booking-sync-view";

const inviteSchema = z
  .object({
    companyId: z.uuid(),
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    idempotencyKey: z.uuid(),
  })
  .strict();
const disconnectSchema = z.object({ connectionId: z.uuid() }).strict();
const resolveSchema = z.discriminatedUnion("action", [
  z
    .object({
      bookingId: z.uuid(),
      action: z.literal("link"),
      candidacyId: z.uuid(),
    })
    .strict(),
  z.object({ bookingId: z.uuid(), action: z.literal("dismiss") }).strict(),
]);

function fields(form: FormData): unknown {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (keys.some((key) => form.getAll(key).length !== 1)) return null;
  return Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}

function refreshCompany(): void {
  try {
    revalidatePath("/companies/[companyId]", "page");
  } catch {
    /* The stored command stays successful. */
  }
}

export async function inviteBookingAction(
  _previous: BookingInviteState,
  form: FormData,
): Promise<BookingInviteState> {
  const actor = await requireActiveMember();
  const parsed = inviteSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  if (offeredBookingProviders(loadBookingWebRuntimes()).length === 0)
    return { status: "error", code: "unavailable" };
  let database: Database | undefined;
  try {
    const link = createBookingToken();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.createBookingInvitation(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        companyId: parsed.data.companyId,
        email: parsed.data.email,
        tokenHash: link.hash,
        idempotencyKey: parsed.data.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    switch (result.outcome) {
      case "accepted":
        refreshCompany();
        return {
          status: "success",
          connectionPath: sharedBookingLinkPath(link.token),
          email: parsed.data.email,
        };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function disconnectBookingAction(
  _previous: BookingDisconnectState,
  form: FormData,
): Promise<BookingDisconnectState> {
  const actor = await requireActiveMember();
  const parsed = disconnectSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    const correlationId = randomUUID();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.disconnectBookingConnection(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { connectionId: parsed.data.connectionId, correlationId },
    );
    switch (result.outcome) {
      case "accepted":
        if (result.outboxEventId !== null)
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
        refreshCompany();
        return { status: "success" };
      case "already_disconnected":
        refreshCompany();
        return { status: "success" };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function resolveMeetingBookingAction(
  _previous: MeetingBookingResolveState,
  form: FormData,
): Promise<MeetingBookingResolveState> {
  const actor = await requireActiveMember();
  const parsed = resolveSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.resolveMeetingBooking(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        bookingId: parsed.data.bookingId,
        action: parsed.data.action,
        candidacyId:
          parsed.data.action === "link" ? parsed.data.candidacyId : null,
        correlationId: randomUUID(),
      },
    );
    switch (result.outcome) {
      case "accepted":
        refreshCompany();
        return { status: "success" };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "state_conflict":
        refreshCompany();
        return { status: "error", code: "conflict" };
      default:
        return { status: "error", code: "invalid" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
