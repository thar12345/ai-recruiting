"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { reuseCompanySendingDomain } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type {
  CompanySendingDomainsState,
  ReuseCompanyDomainState,
} from "./company-sending-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedA2OutboxWake } from "@/server/a2-outbox-wake";

const roleInput = z.object({ roleId: z.uuid() }).strict();
const setupInput = z
  .object({
    roleId: z.uuid(),
    companySendingDomainId: z.uuid(),
    expectedRoleLockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .transform(BigInt)
      .refine((value) => value <= BigInt("9223372036854775807")),
    idempotencyKey: z.uuid(),
    inboxes: z
      .string()
      .max(12_288)
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: "custom", message: "Invalid inboxes" });
          return z.NEVER;
        }
      })
      .pipe(
        z
          .array(
            z
              .object({
                firstName: z.string().trim().min(1).max(60),
                lastName: z.string().trim().min(1).max(60),
                title: z.string().trim().min(1).max(60),
                localPart: z.string().trim().min(1).max(64),
              })
              .strict(),
          )
          .min(1)
          .max(3),
      ),
  })
  .strict();

export async function loadCompanySendingDomainsAction(
  input: unknown,
): Promise<CompanySendingDomainsState> {
  const actor = await requireActiveMember();
  const parsed = roleInput.safeParse(input);
  if (!parsed.success) return { status: "error", code: "not-found" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadReusableCompanySendingDomains({
      ...parsed.data,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
    });
    switch (result.outcome) {
      case "ready":
        return {
          status: "ready",
          domains: result.domains,
          roleLockVersion: result.roleLockVersion.toString(),
        };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "role_not_found":
        return { status: "error", code: "not-found" };
    }
    return { status: "error", code: "unavailable" };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function reuseCompanySendingDomainAction(
  _previous: ReuseCompanyDomainState,
  form: FormData,
): Promise<ReuseCompanyDomainState> {
  const actor = await requireActiveMember();
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (keys.length !== 5 || keys.some((key) => form.getAll(key).length !== 1))
    return { status: "error", code: "invalid" };
  const parsed = setupInput.safeParse(
    Object.fromEntries(keys.map((key) => [key, form.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  let committed = false;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const correlationId = randomUUID();
    const result = await reuseCompanySendingDomain(database, {
      ...parsed.data,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId,
    });
    switch (result.outcome) {
      case "set_up":
      case "already_set_up":
        committed = true;
        for (const outboxEventId of result.outboxEventIds)
          scheduleCommittedA2OutboxWake({ correlationId, outboxEventId });
        revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
        return { status: "success" };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "role_not_found":
        return { status: "error", code: "not-found" };
      case "domain_not_available":
        return { status: "error", code: "domain-not-available" };
      case "role_already_set_up":
        return { status: "error", code: "role-already-set-up" };
      case "local_part_taken":
        return { status: "error", code: "local-part-taken" };
      case "conflict":
        return { status: "error", code: "conflict" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
    }
    return { status: "error", code: "unavailable" };
  } catch {
    return committed
      ? { status: "success" }
      : { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
