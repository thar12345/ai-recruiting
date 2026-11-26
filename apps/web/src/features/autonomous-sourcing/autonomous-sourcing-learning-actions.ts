"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { editAutonomousSourcingLearnings } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingLearningActionError,
  AutonomousSourcingLearningActionState,
} from "./autonomous-sourcing-learning-action-state";

/** What the tables hold at most; a longer list is not a request the screen makes. */
const maximumLines = 50;
/** Four UTF-16 units a character at the most, so the door's own limit is the one that speaks. */
const maximumTextLength = 300 * 4;
const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const fieldsSchema = z
  .object({
    expectedLockVersion: lockVersionSchema,
    expectedVersionId: z.union([z.literal(""), z.uuid()]),
    idempotencyKey: z.uuid(),
    lines: z.string().max(maximumLines * (maximumTextLength + 100)),
    roleId: z.uuid(),
  })
  .strict();
const linesSchema = z
  .array(
    z
      .object({
        sourceLineId: z.uuid().nullable(),
        text: z.string().max(maximumTextLength),
      })
      .strict(),
  )
  .max(maximumLines);
const keys = new Set([
  "roleId",
  "expectedVersionId",
  "expectedLockVersion",
  "lines",
  "idempotencyKey",
]);

function learningsPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/learnings`;
}

function revalidateLearnings(roleId: string): void {
  // A failure here must not hide a write that is already stored.
  try {
    revalidatePath(learningsPath(roleId));
  } catch {
    // The page shows the stored list on its next load regardless.
  }
}

/**
 * Framework fields ($ACTION_*) are not part of the contract. Everything else must
 * be exactly the expected keys, each posted once, so a client cannot add an actor
 * id or any other field the command did not ask for.
 */
function readForm(formData: FormData) {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  const parsed = fieldsSchema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(parsed.data.lines);
  } catch {
    return null;
  }
  const lines = linesSchema.safeParse(decoded);
  if (!lines.success) return null;
  return { ...parsed.data, lines: lines.data };
}

const error = (
  refusal: AutonomousSourcingLearningActionError,
): AutonomousSourcingLearningActionState => ({ ...refusal, status: "error" });

type Answer = Awaited<ReturnType<typeof editAutonomousSourcingLearnings>>;

/** Words an answer: stored, refused for a reason the Member can act on, or unknown. */
function stateOf(answer: Answer): AutonomousSourcingLearningActionState {
  switch (answer.outcome) {
    case "edited":
    case "replayed":
      return { edit: "saved", status: "success" };
    case "unchanged":
      return { edit: "unchanged", status: "success" };
    case "protected_attribute":
      return error({
        code: "protected_attribute",
        findings: answer.findings.map((finding) => ({
          category: finding.category,
          index: finding.index,
        })),
      });
    case "empty_line":
    case "line_too_long":
      return error({ code: answer.outcome, index: answer.index });
    case "duplicate_line":
      return error({
        code: "duplicate_line",
        firstIndex: answer.firstIndex,
        index: answer.index,
      });
    case "too_many_lines":
      return error({ code: "too_many_lines", limit: answer.limit });
    case "stale":
      return error({ code: "stale" });
    case "idempotency_conflict":
      return error({ code: "conflict" });
    case "invalid_request":
      return error({ code: "invalid" });
    case "role_not_found":
      return error({ code: "not_found" });
    default:
      // An outcome this build does not know is never success.
      return error({ code: "unavailable" });
  }
}

/**
 * Saves the whole list of a Role's learnings. The application command screens
 * every line before the database is called. A stale save refreshes the page, so
 * the Member sees the list that won while the form keeps what they typed.
 */
export async function saveAutonomousSourcingLearningsAction(
  _state: AutonomousSourcingLearningActionState,
  formData: FormData,
): Promise<AutonomousSourcingLearningActionState> {
  const fields = readForm(formData);
  if (fields === null) return error({ code: "invalid" });
  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();

  let database: Database | undefined;
  let answer: Answer;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    answer = await editAutonomousSourcingLearnings(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      expectedVersionId:
        fields.expectedVersionId === "" ? null : fields.expectedVersionId,
      idempotencyKey: fields.idempotencyKey,
      lines: fields.lines,
      roleId: fields.roleId,
    });
  } catch {
    return error({ code: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (answer.outcome === "actor_forbidden") redirect("/not-authorized");
  const state = stateOf(answer);
  if (state.status === "success" || answer.outcome === "stale") {
    revalidateLearnings(fields.roleId);
  }
  return state;
}
