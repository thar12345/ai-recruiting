import { saveSourcingBrief } from "@provena/application";
import {
  sourcingQuestionItemResultSchema,
  textMentionsProtectedAttribute,
  type SourcingBrief,
} from "@provena/contracts";
import {
  projectSourcingUnlock,
  sourcingBriefV1ItemKeys,
  sourcingBriefItemRequired,
  sourcingBriefOpenItems,
  sourcingBriefProgress,
  type SourcingBriefV1ItemKey,
} from "@provena/domain";
import { z } from "zod";

import { defineAgentTool } from "../runner.ts";
import {
  briefSaveFailure,
  readRoleBrainVersion,
  readStoredBrief,
} from "./brief-tool-data.ts";

const maximumSuggestions = 6;
const maximumLabelLength = 100;
const maximumWhyLength = 160;

const input = z.strictObject({
  itemKey: z.enum(sourcingBriefV1ItemKeys),
  roleId: z.uuid(),
  suggestions: z
    .array(
      z.strictObject({
        label: z.string().max(maximumLabelLength),
        providerCompanyId: z.string().max(64).nullable(),
      }),
    )
    .min(1)
    .max(maximumSuggestions)
    .nullable(),
  whyAsking: z.string().max(maximumWhyLength),
});

const output = sourcingQuestionItemResultSchema;

const modelOutput = z.strictObject({
  asked: z.enum(sourcingBriefV1ItemKeys),
  progress: z.strictObject({
    aboutTotal: z.int().min(0),
    questionNumber: z.int().min(0),
  }),
  required: z.boolean(),
  skippable: z.boolean(),
});

const refusedConflict = (reason: string) =>
  ({ code: "state_conflict", reason, status: "refused" }) as const;
const refusedInput = (reason: string) =>
  ({ code: "invalid_input", reason, status: "refused" }) as const;

function isCompanyItem(itemKey: SourcingBriefV1ItemKey): boolean {
  return itemKey === "target_companies" || itemKey === "excluded_companies";
}

/**
 * Asks the Member one question about one brief item, as a card. It refuses
 * what would make a bad question: an item that is already answered, a second
 * question in the same turn, a brief with nothing left to ask, wording about
 * age or gender, and a company the chat has not looked up. An item a Brain
 * answers is asked too, with that answer offered for the Member to confirm. It
 * records the question in the brief, so the card and the next turn know what is
 * being waited on.
 */
export const sourcingAskQuestion = defineAgentTool({
  description:
    "Ask the Member one question about one open item of the Role's search brief, as a card: one per turn. When a Brain or the job description answers the item, offer that answer as the first suggestion and say in whyAsking where it comes from, so the Member confirms or changes it. whyAsking is one short reason. suggestions: up to 6; company items need a providerCompanyId from company_lookup, others null. Never mention age or gender. Then wait.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_ask_question",
  output,
  personalData: "none",
  resultKind: "sourcing_question",
  run: async (ctx, request) => {
    let roleBrain: ReturnType<typeof readRoleBrainVersion> | undefined;
    const readRoleBrain = () =>
      (roleBrain ??= readRoleBrainVersion(ctx, request.roleId));

    const read = await readStoredBrief(ctx, request.roleId, async () => {
      const role = await readRoleBrain();
      return role.ok ? role.brief.roleBrain.versionId : null;
    });
    if (!read.ok) return read.failure;
    const { stored } = read;
    const { brief } = stored;
    const { itemKey } = request;

    // The save refuses the same way. Asking first keeps a Brain that holds the
    // answer from hiding that the Role Brain is not approved.
    const brainRole = await readRoleBrain();
    if (brainRole.ok && brainRole.brief.roleStatus !== "archived") {
      const unlock = projectSourcingUnlock(brainRole.brief.roleBrain.state);
      if (unlock.state === "locked") return refusedConflict(unlock.missing);
    }

    if (brief.items[itemKey].status === "answered") {
      return refusedConflict("item_answered");
    }
    if (sourcingBriefOpenItems(brief).length === 0) {
      return refusedConflict("brief_ready_no_open_items");
    }
    if (brief.pendingQuestion?.turnId === ctx.agent.turnId) {
      return refusedConflict("question_already_asked");
    }

    if (
      request.whyAsking.trim() === "" ||
      textMentionsProtectedAttribute(request.whyAsking) ||
      (request.suggestions ?? []).some(
        (suggestion) =>
          suggestion.label.trim() === "" ||
          textMentionsProtectedAttribute(suggestion.label),
      )
    ) {
      return refusedInput("protected_or_empty_text");
    }

    const suggestions: { label: string; providerCompanyId: string | null }[] =
      [];
    const asked = request.suggestions ?? [];
    if (isCompanyItem(itemKey)) {
      if (asked.some((suggestion) => suggestion.providerCompanyId === null)) {
        return refusedInput("company_suggestion_needs_id");
      }
      if (asked.length > 0) {
        const grounded = await ctx.ports.loadAgentConversationGroundedCompanies(
          {
            ...ctx.actor,
            conversationId: ctx.agent.conversationId,
          },
        );
        if (grounded.outcome !== "loaded") {
          return {
            code:
              grounded.outcome === "actor_forbidden"
                ? "actor_forbidden"
                : grounded.outcome === "invalid_request"
                  ? "invalid_input"
                  : "not_found",
            reason: "sourcing_brief_not_found",
            status: "refused",
          };
        }
        const names = new Map(
          grounded.companies.map((company) => [
            company.providerCompanyId,
            company.name,
          ]),
        );
        for (const suggestion of asked) {
          const name = names.get(suggestion.providerCompanyId ?? "");
          if (name === undefined) return refusedInput("company_ungrounded");
          suggestions.push({
            label: name,
            providerCompanyId: suggestion.providerCompanyId,
          });
        }
      }
    } else {
      if (asked.some((suggestion) => suggestion.providerCompanyId !== null)) {
        return refusedInput("suggestion_not_for_item");
      }
      suggestions.push(
        ...asked.map((suggestion) => ({
          label: suggestion.label,
          providerCompanyId: null,
        })),
      );
    }

    const next: SourcingBrief = {
      ...brief,
      pendingQuestion: {
        itemKey,
        kind: "item",
        toolCallId: ctx.agent.toolCallId,
        turnId: ctx.agent.turnId,
      },
    };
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

    const required = sourcingBriefItemRequired(saved.brief, itemKey);
    return {
      data: {
        itemKey,
        progress: sourcingBriefProgress(saved.brief),
        required,
        roleId: request.roleId,
        skippable: !required,
        suggestions,
        toolCallId: ctx.agent.toolCallId,
        versionNumber: saved.versionNumber,
        whyAsking: request.whyAsking.trim(),
      },
      replayed: saved.outcome === "unchanged",
      status: "ok",
    };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "internal_edit",
  toModel: (data) => ({
    asked: data.itemKey,
    progress: data.progress,
    required: data.required,
    skippable: data.skippable,
  }),
  version: 1,
});
