import { loadSourcingCandidate } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { failureResult } from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";
import { packFailures } from "../sourcing/pack-failures.ts";
import { visibleRequirements } from "../sourcing/pack-model.ts";

const input = z.strictObject({ candidateId: z.uuid(), packId: z.uuid() });

const output = toolResultDataSchemas.candidate_profile;
const profile = output.shape;

/**
 * Numbers and verdict words only. A candidate's name, title, employer,
 * location, headline and the judge's sentences stay on the screen: the model
 * reasons over counts, indexes and verdicts, never over a person's profile.
 */
const modelOutput = z.strictObject({
  band: profile.band,
  candidateId: profile.candidateId,
  monthsInCurrentRole: profile.monthsInCurrentRole,
  packId: profile.packId,
  requirements: z
    .array(
      z.strictObject({
        index: z.int().min(0),
        verdict: profile.requirements.element.shape.verdict,
      }),
    )
    .max(12),
  yearsOfExperience: profile.yearsOfExperience,
});

export const candidateGetProfile = defineAgentTool({
  description:
    "Read one candidate of a pack by candidate id and pack id: whether they are a match or near miss, a verdict (met, not confirmed or short) for each requirement by the index sourcing_get_pack gave it, whole years of experience and whole months in the current role. It returns numbers only, never the candidate's name or profile text. The candidate must be in the pack.",
  gates: [],
  input,
  modelOutput,
  name: "candidate_get_profile",
  output,
  personalData: "candidate",
  resultKind: "candidate_profile",
  run: async (ctx, request) => {
    const { roleId } = ctx.scope;
    if (roleId === null) {
      return {
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      };
    }
    const result = await loadSourcingCandidate(ctx.ports, {
      ...ctx.actor,
      candidateId: request.candidateId,
      now: ctx.now(),
      packId: request.packId,
      roleId,
    });
    if (!result.ok) return failureResult(packFailures, result.error.code);
    const { candidate } = result;
    return {
      data: {
        band: candidate.band,
        candidateId: candidate.candidateId,
        currentCompanyName: candidate.currentCompanyName,
        currentTitle: candidate.currentTitle,
        fullName: candidate.fullName,
        headline: candidate.headline,
        location: candidate.location,
        monthsInCurrentRole: candidate.monthsInCurrentRole,
        packId: candidate.packId,
        personId: candidate.personId,
        requirements: candidate.requirements.map((requirement) => ({
          explanation: requirement.explanation,
          id: requirement.id,
          label: requirement.label,
          protected: requirement.protected,
          verdict: requirement.verdict,
        })),
        roleId: candidate.roleId,
        threadId: candidate.threadId,
        yearsOfExperience: candidate.yearsOfExperience,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  subjects: (data) => [data.personId],
  tier: "read",
  toModel: (data) => ({
    band: data.band,
    candidateId: data.candidateId,
    monthsInCurrentRole: data.monthsInCurrentRole,
    packId: data.packId,
    requirements: visibleRequirements(data.requirements).map(
      ({ index, requirement }) => ({ index, verdict: requirement.verdict }),
    ),
    yearsOfExperience: data.yearsOfExperience,
  }),
  version: 1,
});
