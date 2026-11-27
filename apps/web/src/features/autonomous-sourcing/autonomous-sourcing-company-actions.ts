"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  addAutonomousSourcingTargetCompany,
  providerCompanyDomainOf,
  removeAutonomousSourcingTarget,
  requestAutonomousSourcingTargetListBuild,
  restoreAutonomousSourcingTarget,
  setAutonomousSourcingTargetPin,
  type AddAutonomousSourcingTargetCompanyResult,
  type RequestAutonomousSourcingTargetListBuildResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { textMentionsProtectedAttribute } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { companyNameKey } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type {
  AutonomousSourcingAddCompanyActionState,
  AutonomousSourcingAddCompanyErrorCode,
  AutonomousSourcingCompanyActionErrorCode,
  AutonomousSourcingCompanyActionState,
  AutonomousSourcingCompanyEdit,
  AutonomousSourcingRefreshActionState,
  AutonomousSourcingRefreshErrorCode,
} from "./autonomous-sourcing-company-action-state";

const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const editFields = {
  expectedLockVersion: lockVersionSchema,
  idempotencyKey: z.uuid(),
  roleId: z.uuid(),
  targetCompanyId: z.uuid(),
};
const editSchema = z.object(editFields).strict();
const pinSchema = z
  .object({ ...editFields, pinned: z.enum(["true", "false"]) })
  .strict();
const editKeys = new Set([
  "roleId",
  "targetCompanyId",
  "expectedLockVersion",
  "idempotencyKey",
]);
const pinKeys = new Set([...editKeys, "pinned"]);

const maximumNameLength = 300;
const maximumWebsiteLength = 2_048;
const addSchema = z
  .object({
    idempotencyKey: z.uuid(),
    name: z.string().max(maximumNameLength * 4),
    roleId: z.uuid(),
    website: z.string().max(maximumWebsiteLength * 2),
  })
  .strict();
const addKeys = new Set(["roleId", "name", "website", "idempotencyKey"]);

/** Every refusal the add door can answer, mapped to what the dialog says. */
const addRefusals: Readonly<
  Partial<
    Record<
      AddAutonomousSourcingTargetCompanyResult["outcome"],
      AutonomousSourcingAddCompanyErrorCode
    >
  >
> = Object.freeze({
  already_listed: "already_listed",
  company_excluded: "company_excluded",
  idempotency_conflict: "conflict",
  invalid_request: "invalid",
  monthly_cap_reached: "monthly_cap_reached",
  role_inactive: "role_inactive",
  role_not_found: "not_found",
  target_removed: "target_removed",
});

const refreshSchema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();
const refreshKeys = new Set(["roleId", "idempotencyKey"]);

/** Every refusal the build door can answer, mapped to what the button says. */
const refreshRefusals: Readonly<
  Partial<
    Record<
      RequestAutonomousSourcingTargetListBuildResult["outcome"],
      AutonomousSourcingRefreshErrorCode
    >
  >
> = Object.freeze({
  company_brain_missing: "company_brain_missing",
  idempotency_conflict: "conflict",
  invalid_request: "invalid",
  monthly_cap_reached: "monthly_cap_reached",
  not_enabled: "not_enabled",
  paused: "paused",
  role_brain_not_approved: "role_brain_not_approved",
  role_inactive: "role_inactive",
  role_not_found: "not_found",
  seniority_band_missing: "seniority_band_missing",
});

/** What the three doors share in an answer. */
type EditAnswer = Readonly<{
  outcome: string;
  cancelledSearchCount: number | null;
}>;

const refusals: Readonly<
  Record<string, AutonomousSourcingCompanyActionErrorCode>
> = Object.freeze({
  idempotency_conflict: "conflict",
  invalid_request: "invalid",
  not_found: "not_found",
  state_conflict: "conflict",
  target_removed: "conflict",
});
/** An answer that says the company is now as the Member asked. */
const stored = new Set([
  "pinned",
  "unpinned",
  "removed",
  "restored",
  "unchanged",
  "replayed",
]);

function companiesPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/companies`;
}

function revalidateCompanies(roleId: string): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(companiesPath(roleId));
  } catch {
    // The page shows the stored list on its next load regardless.
  }
}

/**
 * Framework fields ($ACTION_*) are not part of the contract. Everything else must
 * be exactly the expected keys, each posted once, so a client cannot add an actor
 * id or any other field the command did not ask for.
 */
function readForm<Schema extends z.ZodType>(
  formData: FormData,
  keys: ReadonlySet<string>,
  schema: Schema,
): z.output<Schema> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  return parsed.success ? parsed.data : null;
}

/**
 * Runs one edit, then words the answer. A refusal of a stale page refreshes the
 * list so the Member sees what changed; a refusal the page could not have caused
 * leaves it as it was.
 */
async function runEdit(
  roleId: string,
  edit: AutonomousSourcingCompanyEdit,
  run: (database: Database) => Promise<EditAnswer>,
): Promise<AutonomousSourcingCompanyActionState> {
  let database: Database | undefined;
  let answer: EditAnswer;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    answer = await run(database);
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (answer.outcome === "actor_forbidden") redirect("/not-authorized");
  if (stored.has(answer.outcome)) {
    revalidateCompanies(roleId);
    return {
      cancelledSearchCount: answer.cancelledSearchCount ?? 0,
      edit,
      status: "success",
    };
  }
  const code = refusals[answer.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  if (code === "conflict") revalidateCompanies(roleId);
  return { code, status: "error" };
}

export async function pinAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, pinKeys, pinSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  // Outside runEdit's try block: an unauthenticated caller is redirected by a
  // thrown control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  const pinned = fields.pinned === "true";
  return runEdit(fields.roleId, pinned ? "pinned" : "unpinned", (database) =>
    setAutonomousSourcingTargetPin(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      pinned,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}

export async function removeAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, editKeys, editSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const actor = await requireActiveMember();
  return runEdit(fields.roleId, "removed", (database) =>
    removeAutonomousSourcingTarget(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}

export async function restoreAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, editKeys, editSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const actor = await requireActiveMember();
  return runEdit(fields.roleId, "restored", (database) =>
    restoreAutonomousSourcingTarget(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}

/**
 * Adds a company by name and an optional website. Everything the form can get
 * wrong is refused here, before any database call: a name with nothing to match, a
 * name that mentions a protected characteristic, and a website that is not a
 * company's own (a job board or a social site would never be the host Exa reports).
 * The check itself is background work the database queues with the company, and the
 * dispatcher is woken once it is committed.
 */
export async function addAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingAddCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingAddCompanyActionState> {
  const fields = readForm(formData, addKeys, addSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const name = fields.name.trim();
  if (name.length > maximumNameLength) {
    return { code: "invalid", status: "error" };
  }
  if (textMentionsProtectedAttribute(name)) {
    return { code: "name_refused", status: "error" };
  }
  if (companyNameKey(name).length < 2) {
    return { code: "name_invalid", status: "error" };
  }
  const website = fields.website.trim();
  const domain = website === "" ? null : providerCompanyDomainOf(website);
  if (website !== "" && domain === null) {
    return { code: "website_invalid", status: "error" };
  }
  // Outside the try block below: an unauthenticated caller is redirected by a
  // thrown control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let result: AddAutonomousSourcingTargetCompanyResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await addAutonomousSourcingTargetCompany(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      domain,
      idempotencyKey: fields.idempotencyKey,
      name,
      roleId: fields.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "requested" || result.outcome === "replayed") {
    if (result.targetCompanyId === null) {
      return { code: "unavailable", status: "error" };
    }
    // The company is committed, so the dispatcher is woken after the response; its
    // own sweep recovers a wake that does not arrive.
    if (result.outcome === "requested" && result.outboxEventId !== null) {
      scheduleCommittedOutboxWake({
        correlationId,
        outboxEventId: result.outboxEventId,
      });
    }
    revalidateCompanies(fields.roleId);
    return {
      status: "success",
      targetCompanyId: result.targetCompanyId,
      wasReplayed: result.wasReplayed,
    };
  }
  const code = addRefusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A company the page did not show as listed, removed or excluded means the page
  // is behind, so it is refreshed; a request the form could not have caused is not.
  if (
    code === "already_listed" ||
    code === "target_removed" ||
    code === "company_excluded"
  ) {
    revalidateCompanies(fields.roleId);
  }
  return { code, status: "error" };
}

/**
 * Asks for a new build of the Role's list: the agent proposes companies again, Exa
 * confirms each, and the confirmed ones join the list. The keys are checked before
 * anything else, so a client cannot add a field the command did not ask for. A
 * press made while a build runs finds that build (`running`) and starts no second
 * one. The build is committed with its event, so the dispatcher is woken after the
 * response; its own sweep recovers a wake that does not arrive.
 */
export async function refreshAutonomousSourcingTargetListAction(
  _state: AutonomousSourcingRefreshActionState,
  formData: FormData,
): Promise<AutonomousSourcingRefreshActionState> {
  const fields = readForm(formData, refreshKeys, refreshSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  // Outside the try block below: an unauthenticated caller is redirected by a
  // thrown control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let result: RequestAutonomousSourcingTargetListBuildResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await requestAutonomousSourcingTargetListBuild(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (
    result.outcome === "requested" ||
    result.outcome === "running" ||
    result.outcome === "replayed"
  ) {
    if (result.outcome === "requested" && result.outboxEventId !== null) {
      scheduleCommittedOutboxWake({
        correlationId,
        outboxEventId: result.outboxEventId,
      });
    }
    revalidateCompanies(fields.roleId);
    return { running: result.outcome === "running", status: "success" };
  }
  const code = refreshRefusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal the button was not showing means the page is behind, so it is
  // refreshed; a request the button could not have made is not.
  if (code !== "invalid" && code !== "conflict") {
    revalidateCompanies(fields.roleId);
  }
  return { code, status: "error" };
}
