import {
  saveSourcingBrief,
  sourcingBriefOptionLabel,
  withCurrentRoleBrainVersion,
} from "@provena/application";
import {
  sourcingBriefMaximumBytes,
  sourcingBriefMaximumOptionLabelLength,
  sourcingBriefMaximumOptions,
  sourcingBriefMaximumQuestionTextLength,
  sourcingBriefMaximumQuestions,
  sourcingBriefPendingQuestionSchema,
  sourcingBriefQuantifiers,
  sourcingQuestionCardResultSchema,
  textMentionsProtectedAttribute,
  type SourcingBrief,
} from "@provena/contracts";
import {
  companyBrainSections,
  projectSourcingUnlock,
  roleBrainSections,
  sourcingBriefItemKeys,
  sourcingBriefQuestionsLeft,
  sourcingBriefRecommendationSources,
  type SourcingBriefItemKey,
} from "@provena/domain";
import { z } from "zod";

import type { ToolContext, ToolResult } from "../contract.ts";
import { defineAgentTool } from "../runner.ts";
import {
  answerFor,
  briefAnswerFields,
  type BriefAnswerFields,
} from "./brief-answer-fields.ts";
import {
  briefSaveFailure,
  readRoleBrainVersion,
  readStoredBrief,
} from "./brief-tool-data.ts";

const encoder = new TextEncoder();
/**
 * The stored copy of a tool's input is cut at 16 KiB, and a cut input is stored
 * as `{}`. Three questions of six options each can come near that, so the tool
 * keeps the whole request under this size itself.
 */
const maximumInputBytes = 14_000;

/**
 * Flat, as every model-facing input is: `roleBrainOrdinal` is for a Role Brain
 * line and `section` for a Role Brain or Company Brain one; the tool refuses
 * the combinations a source does not use.
 */
const recommendedFrom = z.strictObject({
  roleBrainOrdinal: z.int().nullable(),
  section: z.string().nullable(),
  source: z.enum(sourcingBriefRecommendationSources),
});

/**
 * A choice option's answer is a JSON object of only its item's fields, written
 * as text: the flat answer of `sourcing_update_brief` padded with nulls for
 * every field the item does not use would take most of the offered-tool budget
 * and of the 14 KiB the tool keeps its request under. The tool reads the text
 * with the same flat schema and refuses what it does not hold.
 */
const option = z.strictObject({
  answerJson: z.string().nullable(),
  label: z.string(),
  providerCompanyId: z.string().nullable(),
  recommended: z.boolean(),
});

const question = z.strictObject({
  itemKey: z.enum(sourcingBriefItemKeys),
  options: z.array(option).min(1).max(sourcingBriefMaximumOptions),
  quantifier: z.enum(sourcingBriefQuantifiers).nullable(),
  recommendedFrom,
  text: z.string(),
});

const input = z.strictObject({
  questions: z.array(question).min(1).max(sourcingBriefMaximumQuestions),
  roleId: z.uuid(),
});

type Question = z.infer<typeof question>;
type Option = z.infer<typeof option>;

const output = sourcingQuestionCardResultSchema;

const modelOutput = z.strictObject({
  asked: z.array(z.enum(sourcingBriefItemKeys)).min(1).max(3),
  versionNumber: z.int().min(1),
});

const refusedConflict = (reason: string) =>
  ({ code: "state_conflict", reason, status: "refused" }) as const;
const refusedInput = (reason: string) =>
  ({ code: "invalid_input", reason, status: "refused" }) as const;

function isCompanyItem(itemKey: SourcingBriefItemKey): boolean {
  return itemKey === "target_companies" || itemKey === "excluded_companies";
}

/** Every free-text field of an option's answer: what a later Member save would trust. */
function answerTexts(answer: BriefAnswerFields): readonly string[] {
  return [
    answer.description,
    answer.note,
    ...(answer.places ?? []),
    ...(answer.fields ?? []),
    ...(answer.schools ?? []),
    ...(answer.industries ?? []),
    ...(answer.mustHaves ?? []).map((mustHave) => mustHave.text),
  ].filter((text): text is string => text !== null);
}

/** The refusal reason for the first problem in a question's shape, or null. */
/**
 * A card holds a question of at most 200 characters and an option label of at
 * most 100. The refusal says which limit was passed, so the model shortens that
 * text instead of guessing; a company label is cut to the lookup's name later.
 */
const questionTextTooLong = `question_text_over_${String(sourcingBriefMaximumQuestionTextLength)}_characters`;
const optionLabelTooLong = `option_label_over_${String(sourcingBriefMaximumOptionLabelLength)}_characters`;

function structureProblem(entry: Question): string | null {
  if (entry.text.trim().length > sourcingBriefMaximumQuestionTextLength) {
    return questionTextTooLong;
  }
  const companies = isCompanyItem(entry.itemKey);
  if (
    !companies &&
    entry.options.some(
      (choice) =>
        choice.label.trim().length > sourcingBriefMaximumOptionLabelLength,
    )
  ) {
    return optionLabelTooLong;
  }
  if ((entry.quantifier !== null) !== companies) return "option_not_for_item";
  for (const choice of entry.options) {
    if (companies) {
      if (choice.providerCompanyId === null || choice.answerJson !== null) {
        return "option_not_for_item";
      }
    } else if (
      choice.providerCompanyId !== null ||
      choice.answerJson === null
    ) {
      return "option_not_for_item";
    }
  }
  const recommended = entry.options.filter(
    (choice) => choice.recommended,
  ).length;
  if (companies ? recommended === 0 : recommended !== 1) {
    return "recommendation_count";
  }
  const identities = entry.options.map((choice) =>
    companies ? choice.providerCompanyId : choice.label.trim(),
  );
  if (new Set(identities).size !== identities.length) return "duplicate_option";
  return null;
}

/** The answer text as the flat answer, or null when it is not a JSON object of known fields. */
function parsedAnswer(json: string): BriefAnswerFields | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const parsed = briefAnswerFields.safeParse({
    ...Object.fromEntries(
      Object.keys(briefAnswerFields.shape).map((key) => [key, null]),
    ),
    ...value,
  });
  return parsed.success ? parsed.data : null;
}

/** Whether a question, an option label or an option's answer is empty or asks for an age or a gender. */
function textProblem(
  entry: Question,
  answers: ReadonlyMap<Option, BriefAnswerFields>,
): boolean {
  const own = [entry.text, ...entry.options.map((choice) => choice.label)];
  const inAnswers = entry.options.flatMap((choice) => {
    const answer = answers.get(choice);
    return answer === undefined ? [] : answerTexts(answer);
  });
  return (
    own.some((text) => text.trim() === "") ||
    [...own, ...inAnswers].some((text) => textMentionsProtectedAttribute(text))
  );
}

type RoleBrainRead = Awaited<ReturnType<typeof readRoleBrainVersion>>;

/**
 * Where a recommendation came from, as the brief stores it, or null when the
 * claim does not hold: a Role Brain line must exist with that section and
 * ordinal, a Company Brain source needs a line in that section, and a job
 * description must exist. Each source takes only its own fields.
 */
function storedRecommendedFrom(
  from: Question["recommendedFrom"],
  role: RoleBrainRead,
): unknown {
  const brief = role.ok ? role.brief : null;
  switch (from.source) {
    case "role_brain": {
      const section = roleBrainSections.find((entry) => entry === from.section);
      if (
        brief === null ||
        section === undefined ||
        from.roleBrainOrdinal === null ||
        brief.roleBrain.versionId === null ||
        !brief.roleBrain.items.some(
          (item) =>
            item.section === section && item.ordinal === from.roleBrainOrdinal,
        )
      ) {
        return null;
      }
      return {
        citation: {
          ordinal: from.roleBrainOrdinal,
          roleBrainVersionId: brief.roleBrain.versionId,
          section,
        },
        section,
        source: "role_brain",
      };
    }
    case "company_brain": {
      const section = companyBrainSections.find(
        (entry) => entry === from.section,
      );
      if (
        brief === null ||
        section === undefined ||
        from.roleBrainOrdinal !== null ||
        !brief.companyBrain.items.some((item) => item.section === section)
      ) {
        return null;
      }
      return { section, source: "company_brain" };
    }
    case "job_description":
      return brief?.jobDescription != null &&
        from.section === null &&
        from.roleBrainOrdinal === null
        ? { source: "job_description" }
        : null;
    case "agent":
      return from.section === null && from.roleBrainOrdinal === null
        ? { source: "agent" }
        : null;
  }
}

/**
 * The names the chat's company lookups gave the companies a card offers, by
 * provider id, or the refusal. One read serves every company question, and an
 * id no lookup returned is refused: the model's spelling is never kept.
 */
async function groundedNames(
  ctx: ToolContext,
  questions: readonly Question[],
): Promise<
  | Readonly<{ failure: ToolResult<never>; ok: false }>
  | Readonly<{ names: ReadonlyMap<string, string>; ok: true }>
> {
  const offered = questions.flatMap((entry) =>
    isCompanyItem(entry.itemKey) ? entry.options : [],
  );
  if (offered.length === 0) return { names: new Map(), ok: true };
  const grounded = await ctx.ports.loadAgentConversationGroundedCompanies({
    ...ctx.actor,
    conversationId: ctx.agent.conversationId,
  });
  if (grounded.outcome !== "loaded") {
    return {
      failure: {
        code:
          grounded.outcome === "actor_forbidden"
            ? "actor_forbidden"
            : grounded.outcome === "invalid_request"
              ? "invalid_input"
              : "not_found",
        reason: "sourcing_brief_not_found",
        status: "refused",
      },
      ok: false,
    };
  }
  const names = new Map(
    grounded.companies.map((company) => [
      company.providerCompanyId,
      company.name,
    ]),
  );
  if (offered.some((choice) => !names.has(choice.providerCompanyId ?? ""))) {
    return { failure: refusedInput("company_ungrounded"), ok: false };
  }
  return { names, ok: true };
}

/**
 * Asks the Member up to three questions about brief items on one card, each
 * with a recommended answer already chosen and where it came from. It refuses
 * what would make a bad card: a second card in the same turn, more questions
 * than the brief has left, an item that is already answered or skipped, a question without
 * its recommended answer, wording about age or gender, a recommendation its
 * source does not support, and a company the chat has not looked up. It records
 * the card in the brief, so the card and the next turn know what is being
 * waited on, and counts its questions.
 */
export const sourcingAskQuestion = defineAgentTool({
  description:
    "Ask 1-3 open brief items on one card, once per turn, then wait. Choice items: exactly one option recommended; answerJson holds only that item's fields, as in sourcing_update_brief. Company items: at least one recommended, providerCompanyId from company_lookup, answerJson null, a quantifier; none looked up: ask other items. Others: providerCompanyId and quantifier null. recommendedFrom: role_brain needs section and roleBrainOrdinal (roles_get_brief); company_brain needs section; others null. Never mention age or gender.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_ask_question",
  output,
  personalData: "none",
  resultKind: "sourcing_question",
  run: async (ctx, request) => {
    if (encoder.encode(JSON.stringify(request)).length > maximumInputBytes) {
      return refusedInput("request_too_large");
    }
    let roleBrain: Promise<RoleBrainRead> | undefined;
    const readRoleBrain = () =>
      (roleBrain ??= readRoleBrainVersion(ctx, request.roleId));

    const read = await readStoredBrief(ctx, request.roleId, async () => {
      const role = await readRoleBrain();
      return role.ok ? role.brief.roleBrain.versionId : null;
    });
    if (!read.ok) return read.failure;
    const { stored } = read;
    const { brief } = stored;

    // The save refuses the same way. Asking first keeps a Brain that holds the
    // answer from hiding that the Role Brain is not approved.
    const role = await readRoleBrain();
    if (role.ok && role.brief.roleStatus !== "archived") {
      const unlock = projectSourcingUnlock(role.brief.roleBrain.state);
      if (unlock.state === "locked") return refusedConflict(unlock.missing);
    }

    if (brief.pendingQuestion?.turnId === ctx.agent.turnId) {
      return refusedConflict("question_already_asked");
    }
    if (request.questions.length > sourcingBriefQuestionsLeft(brief)) {
      return refusedConflict("question_limit_reached");
    }

    const itemKeys = request.questions.map((entry) => entry.itemKey);
    if (new Set(itemKeys).size !== itemKeys.length) {
      return refusedInput("duplicate_item");
    }
    for (const entry of request.questions) {
      const problem = structureProblem(entry);
      if (problem !== null) return refusedInput(problem);
    }
    // A card waits on its items, so none may be one the Member already settled.
    const statuses = request.questions.map(
      (entry) => brief.items[entry.itemKey].status,
    );
    if (statuses.includes("answered")) return refusedConflict("item_answered");
    if (statuses.includes("skipped")) return refusedConflict("item_not_open");

    const fields = new Map<Option, BriefAnswerFields>();
    for (const entry of request.questions) {
      for (const choice of entry.options) {
        if (choice.answerJson === null) continue;
        const parsed = parsedAnswer(choice.answerJson);
        if (parsed === null) return refusedInput("answer_json_invalid");
        fields.set(choice, parsed);
      }
    }
    if (request.questions.some((entry) => textProblem(entry, fields))) {
      return refusedInput("protected_or_empty_text");
    }

    const answers = new Map<Option, unknown>();
    for (const entry of request.questions) {
      for (const choice of entry.options) {
        const parsed = fields.get(choice);
        if (parsed === undefined) continue;
        const built = answerFor(entry.itemKey, parsed);
        if (!built.ok) return refusedInput(built.reason);
        answers.set(choice, built.answer);
      }
    }

    const sources = new Map<Question, unknown>();
    for (const entry of request.questions) {
      const from = storedRecommendedFrom(entry.recommendedFrom, role);
      if (from === null) return refusedInput("recommendation_source_invalid");
      sources.set(entry, from);
    }

    const grounded = await groundedNames(ctx, request.questions);
    if (!grounded.ok) return grounded.failure;

    const pending = sourcingBriefPendingQuestionSchema.safeParse({
      kind: "card",
      questions: request.questions.map((entry) => {
        const common = {
          itemKey: entry.itemKey,
          recommendedFrom: sources.get(entry),
          text: entry.text,
        };
        return isCompanyItem(entry.itemKey)
          ? {
              ...common,
              kind: "companies",
              options: entry.options.map((choice) => ({
                label: sourcingBriefOptionLabel(
                  grounded.names.get(choice.providerCompanyId ?? "") ??
                    choice.label,
                ),
                providerCompanyId: choice.providerCompanyId,
                recommended: choice.recommended,
              })),
              quantifier: entry.quantifier,
            }
          : {
              ...common,
              kind: "choice",
              options: entry.options.map((choice) => ({
                answer: answers.get(choice),
                label: choice.label,
                recommended: choice.recommended,
              })),
            };
      }),
      toolCallId: ctx.agent.toolCallId,
      turnId: ctx.agent.turnId,
    });
    if (!pending.success || pending.data.kind !== "card") {
      return refusedInput("invalid_question");
    }
    const card = pending.data;

    // The card this one replaces no longer pins the brief to the Role Brain
    // version it cited, so a citation of the current version can move the pin.
    const base = card.questions.some(
      (entry) => entry.recommendedFrom.source === "role_brain",
    )
      ? withCurrentRoleBrainVersion(
          { ...brief, pendingQuestion: null },
          role.ok ? role.brief.roleBrain.versionId : null,
        )
      : brief;
    const next: SourcingBrief = {
      ...base,
      askedQuestionCount: brief.askedQuestionCount + card.questions.length,
      pendingQuestion: card,
    };
    if (
      encoder.encode(JSON.stringify(next)).length > sourcingBriefMaximumBytes
    ) {
      return refusedInput("question_too_large");
    }
    const saved = await saveSourcingBrief(ctx.ports, {
      ...ctx.actor,
      briefJson: next,
      conversationId: ctx.agent.conversationId,
      correlationId: ctx.correlationId,
      expectedVersion: stored.versionNumber,
      roleId: request.roleId,
      source: "agent",
      toolCallId: ctx.agent.toolCallId,
    });
    if (!saved.ok) {
      return briefSaveFailure(
        request.roleId,
        stored.versionNumber,
        saved.error,
      );
    }

    return {
      data: {
        kind: "card" as const,
        questions: card.questions.map((entry) => ({
          ...entry,
          required: false,
        })),
        roleId: request.roleId,
        toolCallId: ctx.agent.toolCallId,
        versionNumber: saved.versionNumber,
      },
      replayed: saved.outcome === "unchanged",
      status: "ok",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "internal_edit",
  toModel: (data) => ({
    asked: data.questions.map((entry) => entry.itemKey),
    versionNumber: data.versionNumber,
  }),
  version: 2,
});
