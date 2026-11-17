"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  applyMemberBriefAnswer,
  applyMemberCardAnswers,
  loadSourcingBrief,
  saveSourcingBrief,
  type MemberBriefAnswer,
  type SaveSourcingBriefError,
} from "@provena/application";
import { sourcingBriefCardAnswersSchema } from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { sourcingBriefV1ItemKeys } from "@provena/domain";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import { requireActiveMember } from "@/lib/auth/require-member";

import {
  sourcingBriefAnswerModes,
  type SaveSourcingBriefAnswerState,
  type SaveSourcingBriefCardAnswersState,
} from "./sourcing-brief-action-state";

const fieldNames = [
  "companyIds",
  "conversationId",
  "expectedVersion",
  "itemKey",
  "mode",
  "quantifier",
  "roleId",
] as const;

/** A JSON list of provider company ids, as the card picked them. */
const companyIds = z
  .string()
  .max(4_096)
  .transform((value, context): string[] => {
    try {
      const parsed: unknown = JSON.parse(value);
      return z.array(z.string().min(1).max(64)).max(50).parse(parsed);
    } catch {
      context.addIssue({ code: "custom", message: "invalid_company_ids" });
      return z.NEVER;
    }
  });

const cardFieldNames = [
  "answers",
  "conversationId",
  "expectedVersion",
  "roleId",
] as const;

/** The card's answers as the JSON the card posted, parsed by the contract that names every mode. */
const cardAnswers = z
  .string()
  .max(8_192)
  .transform((value, context) => {
    try {
      const parsed = sourcingBriefCardAnswersSchema.safeParse(
        JSON.parse(value),
      );
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: refused below like any other bad answers.
    }
    context.addIssue({ code: "custom", message: "invalid_answers" });
    return z.NEVER;
  });

const cardSchema = z
  .object({
    answers: cardAnswers,
    conversationId: z.uuid(),
    expectedVersion: z.string().regex(/^[1-9]\d{0,8}$/u),
    roleId: z.uuid(),
  })
  .strict();

const schema = z
  .object({
    companyIds,
    conversationId: z.uuid(),
    expectedVersion: z.string().regex(/^[1-9]\d{0,8}$/u),
    itemKey: z.enum(sourcingBriefV1ItemKeys),
    mode: z.enum(sourcingBriefAnswerModes),
    quantifier: z.enum(["any", "current"]),
    roleId: z.uuid(),
  })
  .strict();

/** The fields the form carries, once each, and nothing else. */
function readFields(
  formData: FormData,
  names: readonly string[] = fieldNames,
): Record<string, string> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== names.length ||
    names.some((name) => formData.getAll(name).length !== 1)
  )
    return null;
  const fields: Record<string, string> = {};
  for (const name of names) {
    const value = formData.get(name);
    if (typeof value !== "string") return null;
    fields[name] = value;
  }
  return fields;
}

function answerOf(input: z.infer<typeof schema>): MemberBriefAnswer {
  return input.mode === "companies"
    ? {
        companyIds: input.companyIds,
        itemKey:
          input.itemKey === "excluded_companies"
            ? "excluded_companies"
            : "target_companies",
        mode: "companies",
        quantifier: input.quantifier,
      }
    : { itemKey: input.itemKey, mode: input.mode };
}

type SavedBrief =
  | Readonly<{ ok: true; versionNumber: number }>
  | Readonly<{ error: SaveSourcingBriefError; ok: false }>;

/** The action's outcome for a save: done, or the one code the card says. */
function savedOutcome(saved: SavedBrief): SaveSourcingBriefAnswerState {
  if (saved.ok) return { status: "saved", versionNumber: saved.versionNumber };
  switch (saved.error.code) {
    case "sourcing_brief_conflict":
      return { code: "conflict", status: "error" };
    case "sourcing_brief_role_brain_not_ready":
      return { code: "role_brain_not_ready", status: "error" };
    case "sourcing_brief_turn_running":
      return { code: "turn_running", status: "error" };
    case "sourcing_brief_invalid":
    case "sourcing_brief_company_ungrounded":
    case "sourcing_brief_protected_attribute":
    case "sourcing_brief_education_citation":
    case "sourcing_brief_role_brain_citation":
      return { code: "invalid", status: "error" };
    default:
      return { code: "not_found", status: "error" };
  }
}

async function withDatabase<T>(
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    // An uncertain write is never reported as done.
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * Saves the Member's answer to one question card as a new version of the brief,
 * as the Member's own, for the answers code can build exactly: "any", a skip of
 * an optional item, or companies a lookup in this chat returned. The card then
 * sends a short message so the agent carries on. Anything typed goes to the
 * agent instead and never reaches this action. The door refuses the write while
 * a turn runs, from anyone but the chat's owner, and for a brief that moved.
 */
export async function saveSourcingBriefAnswerAction(
  formData: FormData,
): Promise<SaveSourcingBriefAnswerState> {
  const actor = await requireActiveMember();
  const fields = readFields(formData);
  const input = schema.safeParse(fields);
  if (!input.success) return { code: "invalid", status: "error" };
  await assertChatPilot(actor);

  const command = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const outcome = await withDatabase(async (database) => {
    const loaded = await loadSourcingBrief(database, {
      ...command,
      conversationId: input.data.conversationId,
      roleId: input.data.roleId,
    });
    if (!loaded.ok || loaded.state !== "loaded")
      return { code: "not_found" as const, status: "error" as const };
    if (loaded.versionNumber !== Number(input.data.expectedVersion))
      return { code: "conflict" as const, status: "error" as const };

    const applied = applyMemberBriefAnswer(loaded.brief, answerOf(input.data));
    if (!applied.ok)
      return { code: "invalid" as const, status: "error" as const };

    const saved = await saveSourcingBrief(database, {
      ...command,
      briefJson: applied.brief,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedVersion: loaded.versionNumber,
      roleId: input.data.roleId,
      source: "member",
      toolCallId: null,
    });
    return savedOutcome(saved);
  });
  return outcome ?? { code: "unavailable", status: "error" };
}

/**
 * Saves the answers to every question of a card in one new version of the brief,
 * as the Member's own: the recommended answers, other listed options, companies
 * a lookup in this chat returned, skips and "not sure". Nothing is typed here;
 * the card sends its one note to the agent in the message that follows. An edit
 * of a card the brief no longer waits on saves only the answers code can build
 * from the card's own words. The door refuses the write while a turn runs, from
 * anyone but the chat's owner, and for a brief that moved.
 */
export async function saveSourcingBriefCardAnswersAction(
  formData: FormData,
): Promise<SaveSourcingBriefCardAnswersState> {
  const actor = await requireActiveMember();
  const fields = readFields(formData, cardFieldNames);
  const input = cardSchema.safeParse(fields);
  if (!input.success) return { code: "invalid", status: "error" };
  await assertChatPilot(actor);

  const command = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const outcome = await withDatabase(
    async (database): Promise<SaveSourcingBriefCardAnswersState> => {
      const loaded = await loadSourcingBrief(database, {
        ...command,
        conversationId: input.data.conversationId,
        roleId: input.data.roleId,
      });
      if (!loaded.ok || loaded.state !== "loaded")
        return { code: "not_found", status: "error" };
      if (loaded.versionNumber !== Number(input.data.expectedVersion))
        return { code: "conflict", status: "error" };

      const applied = applyMemberCardAnswers(loaded.brief, {
        answers: input.data.answers.answers,
        toolCallId: input.data.answers.toolCallId,
      });
      if (!applied.ok) {
        return {
          code: applied.reason === "card_not_pending" ? "conflict" : "invalid",
          status: "error",
        };
      }

      const saved = await saveSourcingBrief(database, {
        ...command,
        briefJson: applied.brief,
        conversationId: input.data.conversationId,
        correlationId: randomUUID(),
        expectedVersion: loaded.versionNumber,
        roleId: input.data.roleId,
        source: "member",
        toolCallId: null,
      });
      return savedOutcome(saved);
    },
  );
  return outcome ?? { code: "unavailable", status: "error" };
}
