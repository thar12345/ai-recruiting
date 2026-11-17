import { loadSourcingHiddenVerdictSummary } from "@provena/application";
import type { LoadSourcingHiddenVerdictSummaryResult } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { failureResult } from "../outcome-map.ts";
import type { CommandErrorCode, ToolFailure } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { modelLabel } from "./pack-model.ts";

const failures = {
  sourcing_hidden_verdicts_forbidden: {
    code: "actor_forbidden",
    status: "refused",
  },
  sourcing_hidden_verdicts_not_found: { code: "not_found", status: "refused" },
  sourcing_hidden_verdicts_not_ready: {
    code: "state_conflict",
    status: "refused",
  },
  sourcing_hidden_verdicts_unavailable: {
    retryable: false,
    status: "unavailable",
  },
} as const satisfies Record<
  CommandErrorCode<LoadSourcingHiddenVerdictSummaryResult>,
  ToolFailure
>;

const input = z.strictObject({ packId: z.uuid() });

const output = toolResultDataSchemas.sourcing_run_verdicts;
const row = output.shape.requirements.element;

const modelOutput = z.strictObject({
  countedPeople: output.shape.countedPeople,
  countsAreSample: output.shape.countsAreSample,
  hiddenCount: output.shape.hiddenCount,
  packId: output.shape.packId,
  protectedRequirementCount: output.shape.protectedRequirementCount,
  requirements: z
    .array(
      z.strictObject({
        label: z.string().max(60),
        met: row.shape.met,
        notEnoughEvidence: row.shape.notEnoughEvidence,
        notMet: row.shape.notMet,
        partly: row.shape.partly,
      }),
    )
    .max(12),
});

/**
 * Says how a search's judged Hidden people were left out: for each requirement
 * the count of people the judge found it met, partly met, not met or could not
 * decide. It reads the verdicts kept when a person was hidden and returns
 * counts only, so it names no person and quotes no explanation.
 */
export const sourcingExplainRun = defineAgentTool({
  description:
    "For one pack of the focused Role: how many people the judge hid and, per requirement, how many were met, partly met, not met or undecided. Counts only, no names; people the code hid are excluded; if countsAreSample, only countedPeople were counted. Protected-attribute requirements are counted, not shown.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_explain_run",
  output,
  personalData: "none",
  resultKind: "sourcing_run_verdicts",
  run: async (ctx, request) => {
    const { roleId } = ctx.scope;
    if (roleId === null) {
      return {
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      };
    }
    const result = await loadSourcingHiddenVerdictSummary(ctx.ports, {
      ...ctx.actor,
      roleId,
      runId: request.packId,
    });
    if (!result.ok) return failureResult(failures, result.error.code);
    const { summary } = result;
    return {
      data: {
        countedPeople: summary.countedPeople,
        countsAreSample: summary.countsAreSample,
        hiddenCount: summary.hiddenCount,
        packId: summary.packId,
        protectedRequirementCount: summary.protectedRequirementCount,
        requirements: summary.requirements.map((requirement) => ({
          id: requirement.id,
          label: requirement.label,
          met: requirement.met,
          notEnoughEvidence: requirement.notEnoughEvidence,
          notMet: requirement.notMet,
          partly: requirement.partly,
        })),
        roleId,
        runNumber: summary.runNumber,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  tier: "read",
  toModel: (data) => ({
    countedPeople: data.countedPeople,
    countsAreSample: data.countsAreSample,
    hiddenCount: data.hiddenCount,
    packId: data.packId,
    protectedRequirementCount: data.protectedRequirementCount,
    requirements: data.requirements.map((requirement) => ({
      label: modelLabel(requirement.label),
      met: requirement.met,
      notEnoughEvidence: requirement.notEnoughEvidence,
      notMet: requirement.notMet,
      partly: requirement.partly,
    })),
  }),
  version: 1,
});
