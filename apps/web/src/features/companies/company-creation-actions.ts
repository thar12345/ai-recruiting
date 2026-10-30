"use server";

import "server-only";
import { randomUUID } from "node:crypto";
import { createCompany } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type {
  CompanyCreationActionState,
  CompanyCreationErrorCode,
} from "./company-creation-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const schema = z
  .object({
    name: z.string().min(1).max(400),
    primaryDomain: z.string().max(512),
    trainingUse: z.enum(["allowed", "denied"]),
    idempotencyKey: z.uuid(),
  })
  .strict();
const keys = new Set(Object.keys(schema.shape));
function failed(code: CompanyCreationErrorCode): CompanyCreationActionState {
  return Object.freeze({ status: "error", code });
}
export async function createCompanyAction(
  _previous: CompanyCreationActionState,
  form: FormData,
): Promise<CompanyCreationActionState> {
  const submitted = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || form.getAll(key).length !== 1)
  )
    return failed("invalid");
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, form.get(key)])),
  );
  if (!parsed.success) return failed("invalid");
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let stored: CompanyCreationActionState | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const correlationId = randomUUID();
    const result = await createCompany(database, {
      ...parsed.data,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId,
    });
    switch (result.outcome) {
      case "created":
      case "replayed":
        stored = Object.freeze({
          status: "success",
          companySlug: result.companySlug,
        });
        try {
          revalidatePath("/companies");
        } catch {
          /* The next read still shows the committed Company. */
        }
        try {
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
        } catch {
          /* The durable dispatcher also discovers this event. */
        }
        return stored;
      case "actor_forbidden":
        return failed("forbidden");
      case "company_already_exists":
        return failed("duplicate");
      case "company_inactive":
        return failed("inactive");
      case "idempotency_conflict":
        return failed("conflict");
      case "invalid_request":
        return failed("invalid");
      default:
        return failed("unavailable");
    }
  } catch {
    return stored ?? failed("unavailable");
  } finally {
    if (database !== undefined) await database.close().catch(() => undefined);
  }
}
