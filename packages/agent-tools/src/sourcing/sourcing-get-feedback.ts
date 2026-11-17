import {
  loadAgentSourcingFeedback,
  type AgentSourcingFeedbackRefusal,
} from "@provena/application";
import { toolResultDataSchemas, type ToolResultData } from "@provena/contracts";
import {
  isSourcingRejectionStandardReason,
  sourcingRejectionReasonBriefHints,
} from "@provena/domain";
import { z } from "zod";

import { cutToJsonBytes } from "../model-text.ts";
import { failureResult, type ToolFailure } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

const failures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  no_search: { code: "state_conflict", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  role_not_found: { code: "not_found", status: "refused" },
  run_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<AgentSourcingFeedbackRefusal, ToolFailure>;

const input = z.strictObject({
  /** The pack whose lineage to read; null for the newest pack of this chat's search. */
  packId: z.guid().nullable(),
  roleId: z.guid(),
});

const output = toolResultDataSchemas.sourcing_feedback;
type Feedback = ToolResultData<"sourcing_feedback">;

/** The most Role Brain reasons the model reads; the card lists them all. */
const modelBrainReasons = 5;

/**
 * The most JSON bytes, quotes and escapes included, of one Role Brain reason the
 * model reads. The runner's output limit is in bytes, not characters, and a
 * reason of 200 CJK characters alone takes 600, so five of them with the standard
 * reasons would pass it. This leaves the counts and the standard reasons, which
 * are bounded by their enums, more than a kilobyte of margin.
 */
const modelBrainReasonBytes = 400;

const modelCounts = z.strictObject({
  agentBatch: z.int().min(0),
  oneByOne: z.int().min(0),
});

const modelOutput = z.strictObject({
  approved: modelCounts,
  brainReasons: z
    .array(
      z.strictObject({
        counts: modelCounts,
        text: z.string().min(1).max(200),
      }),
    )
    .max(modelBrainReasons),
  customRejections: modelCounts,
  packId: z.guid(),
  rejected: modelCounts,
  runCount: z.int().min(1),
  standardReasons: z
    .array(
      z.strictObject({
        briefItem: z.string(),
        code: z.string(),
        counts: modelCounts,
        direction: z.enum(["higher", "lower"]).nullable(),
      }),
    )
    .max(5),
});

/**
 * Reads why the Member rejected people in this chat's search: counts of the
 * standard reasons, of the Role Brain items they cited and of their own wording,
 * with the brief item each standard reason points at and the way it leans. The
 * Member's own words and notes about a candidate are never returned. Decisions
 * the Member confirmed from a bulk proposal are counted in full but reported
 * apart from the ones made one candidate at a time. The agent, not code, decides
 * whether and how far to change the brief; this only reads.
 */
export const sourcingGetFeedback = defineAgentTool({
  description:
    "Read why the Member rejected people in this chat's search, as counts: standard reasons with the brief item each points at and its direction, Role Brain items cited, and a count of their own wording (never shown). Bulk-confirmed decisions are counted apart from one-by-one ones. packId null means the newest pack. It covers that search and the ones it continued.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_get_feedback",
  output,
  personalData: "none",
  resultKind: "sourcing_feedback",
  run: async (ctx, request) => {
    const loaded = await loadAgentSourcingFeedback(ctx.ports, {
      ...ctx.actor,
      conversationId: ctx.agent.conversationId,
      roleId: request.roleId,
      runId: request.packId,
    });
    if (loaded.outcome !== "loaded") {
      return failureResult(failures, loaded.outcome);
    }
    const { feedback } = loaded;
    const data = {
      brainReasons: feedback.brainReasons.map((reason) => ({
        counts: reason.counts,
        itemId: reason.itemId,
        text: reason.text,
      })),
      customCounts: feedback.customCounts,
      decided: feedback.decided,
      packId: feedback.packId,
      roleId: request.roleId,
      runCount: feedback.runCount,
      // The door only reports the standard codes; a code this build does not
      // know, or one with no hint, is left out rather than guessed at.
      standardReasons: feedback.standardReasons.flatMap((reason) => {
        if (!isSourcingRejectionStandardReason(reason.code)) return [];
        const hint = sourcingRejectionReasonBriefHints[reason.code];
        return hint === null
          ? []
          : [
              {
                briefItem: hint.item,
                code: reason.code,
                counts: reason.counts,
                direction: hint.direction,
              },
            ];
      }),
    } satisfies Feedback;
    return { data, replayed: false, status: "ok" };
  },
  scope: "role",
  targets: (request) => ({ companyId: null, roleId: request.roleId }),
  tier: "read",
  toModel: (data) => ({
    approved: data.decided.approved,
    brainReasons: data.brainReasons
      .slice(0, modelBrainReasons)
      .map((reason) => ({
        counts: reason.counts,
        text: cutToJsonBytes(reason.text, modelBrainReasonBytes),
      })),
    customRejections: data.customCounts,
    packId: data.packId,
    rejected: data.decided.rejected,
    runCount: data.runCount,
    standardReasons: data.standardReasons,
  }),
  version: 1,
});
