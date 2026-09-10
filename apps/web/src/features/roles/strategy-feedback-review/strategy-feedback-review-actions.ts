"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

import { strategyFeedbackReviewStore } from "./strategy-feedback-review-bridge";
import type { StrategyFeedbackReviewActionState } from "./strategy-feedback-review-state";

const requestFields = new Set([
  "baseStrategyVersionId",
  "completionRevisionId",
  "countsChecksum",
  "idempotencyKey",
  "roleId",
  "sourcingRunId",
  "strategyRootLockVersion",
]);
const resolveFields = new Set([
  "baseStrategyVersionId",
  "completionRevisionId",
  "confirmed",
  "countsChecksum",
  "idempotencyKey",
  "memberReason",
  "reviewChecksum",
  "reviewId",
  "roleId",
  "strategyRootLockVersion",
  "warningAcknowledged",
]);

function exactInput(formData: FormData, keys: ReadonlySet<string>) {
  const names = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    names.length !== keys.size ||
    names.some((name) => !keys.has(name) || formData.getAll(name).length !== 1)
  ) {
    return null;
  }
  const entries = names.map((name) => [name, formData.get(name)] as const);
  if (entries.some(([, value]) => typeof value !== "string")) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

function reason(value: string) {
  const normalized = value.normalize("NFC").trim().split(/\s+/u).join(" ");
  return normalized.length >= 1 && normalized.length <= 500 ? normalized : null;
}

function field(raw: Record<string, string>, name: string) {
  return raw[name] ?? "";
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksum = /^[0-9a-f]{64}$/u;

function validBase(raw: Record<string, string>, requiresRun: boolean) {
  const lockVersion = Number(field(raw, "strategyRootLockVersion"));
  return (
    [
      "baseStrategyVersionId",
      "completionRevisionId",
      "idempotencyKey",
      "roleId",
      ...(requiresRun ? ["sourcingRunId"] : []),
    ].every((name) => uuid.test(field(raw, name))) &&
    checksum.test(field(raw, "countsChecksum")) &&
    Number.isSafeInteger(lockVersion) &&
    lockVersion >= 0
  );
}

function validResolve(raw: Record<string, string>) {
  return (
    validBase(raw, false) &&
    uuid.test(field(raw, "reviewId")) &&
    checksum.test(field(raw, "reviewChecksum")) &&
    (field(raw, "warningAcknowledged") === "true" ||
      field(raw, "warningAcknowledged") === "false")
  );
}

const failure = (code: string): StrategyFeedbackReviewActionState =>
  Object.freeze({ code, status: "error" });
const success = (code: string): StrategyFeedbackReviewActionState =>
  Object.freeze({ code, status: "success" });

async function withDatabase<T>(run: (database: Database) => Promise<T>) {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** Persist the exact bounded review request; feedback text never crosses FormData. */
export async function requestStrategyFeedbackReviewAction(
  _previous: StrategyFeedbackReviewActionState,
  formData: FormData,
): Promise<StrategyFeedbackReviewActionState> {
  const actor = await requireActiveMember();
  const raw = exactInput(formData, requestFields);
  if (raw === null || !validBase(raw, true)) return failure("invalid");
  const result = await withDatabase((database) =>
    strategyFeedbackReviewStore(database).requestStrategyFeedbackReview({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      baseStrategyVersionId: field(raw, "baseStrategyVersionId"),
      completionRevisionId: field(raw, "completionRevisionId"),
      correlationId: randomUUID(),
      countsChecksum: field(raw, "countsChecksum"),
      idempotencyKey: field(raw, "idempotencyKey"),
      roleId: field(raw, "roleId"),
      sourcingRunId: field(raw, "sourcingRunId"),
      strategyRootLockVersion: Number(field(raw, "strategyRootLockVersion")),
    }),
  );
  if (result === null) return failure("unavailable");
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (
    result.outcome !== "queued" &&
    result.outcome !== "no_change" &&
    result.outcome !== "replayed"
  ) {
    return failure(result.outcome);
  }
  revalidatePath(`/roles/${field(raw, "roleId")}/sourcing`);
  return success(result.outcome);
}

async function resolveReview(
  formData: FormData,
  action: "acceptStrategyFeedbackReview" | "rejectStrategyFeedbackReview",
): Promise<StrategyFeedbackReviewActionState> {
  const actor = await requireActiveMember();
  const raw = exactInput(formData, resolveFields);
  if (
    raw === null ||
    field(raw, "confirmed") !== "true" ||
    !validResolve(raw)
  ) {
    return failure("invalid");
  }
  const memberReason = reason(field(raw, "memberReason"));
  if (memberReason === null) return failure("invalid");
  const result = await withDatabase((database) =>
    strategyFeedbackReviewStore(database)[action]({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      baseStrategyVersionId: field(raw, "baseStrategyVersionId"),
      completionRevisionId: field(raw, "completionRevisionId"),
      correlationId: randomUUID(),
      countsChecksum: field(raw, "countsChecksum"),
      idempotencyKey: field(raw, "idempotencyKey"),
      memberReason,
      reviewChecksum: field(raw, "reviewChecksum"),
      reviewId: field(raw, "reviewId"),
      roleId: field(raw, "roleId"),
      strategyRootLockVersion: Number(field(raw, "strategyRootLockVersion")),
      warningAcknowledged: field(raw, "warningAcknowledged") === "true",
    }),
  );
  if (result === null) return failure("unavailable");
  if (result.outcome === "forbidden") redirect("/not-authorized");
  const expected =
    action === "acceptStrategyFeedbackReview" ? "accepted" : "rejected";
  if (result.outcome !== expected && result.outcome !== "replayed") {
    return failure(result.outcome);
  }
  revalidatePath(`/roles/${field(raw, "roleId")}/sourcing`);
  return success(result.outcome);
}

export async function acceptStrategyFeedbackReviewAction(
  _previous: StrategyFeedbackReviewActionState,
  formData: FormData,
) {
  return resolveReview(formData, "acceptStrategyFeedbackReview");
}

export async function rejectStrategyFeedbackReviewAction(
  _previous: StrategyFeedbackReviewActionState,
  formData: FormData,
) {
  return resolveReview(formData, "rejectStrategyFeedbackReview");
}
