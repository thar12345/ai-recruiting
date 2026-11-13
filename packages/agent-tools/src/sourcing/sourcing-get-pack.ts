import { loadSourcingPack } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";
import { z } from "zod";

import { jsonByteLength } from "../model-text.ts";
import { failureResult } from "../outcome-map.ts";
import { defineAgentTool, modelOutputByteLimit } from "../runner.ts";
import { packFailures } from "./pack-failures.ts";
import { modelLabel, visibleRequirements } from "./pack-model.ts";

const maximumModelMatches = 20;
const maximumModelNearMisses = 10;

const input = z.strictObject({ packId: z.uuid() });

const output = toolResultDataSchemas.sourcing_pack;
const pack = output.shape;

const modelCandidate = z.strictObject({
  candidateId: z.guid(),
  /** Indexes of the visible requirements this candidate is short on. */
  short: z.array(z.int().min(0)).max(12),
});

const modelOutput = z.strictObject({
  /**
   * How many candidates `requirements` counts: the pack's first Matches and
   * Near misses the tool holds, which can be fewer than `matches` plus
   * `nearMisses`.
   */
  countedCandidates: z.int().min(0),
  /** True when `countedCandidates` is fewer than the pack's candidates. */
  countsAreSample: z.boolean(),
  matchCandidates: z.array(modelCandidate).max(maximumModelMatches),
  matches: pack.matches,
  nearMissCandidates: z.array(modelCandidate).max(maximumModelNearMisses),
  nearMisses: pack.nearMisses,
  packId: pack.packId,
  protectedRequirementCount: z.int().min(0).max(12),
  requirements: z
    .array(
      z.strictObject({
        index: z.int().min(0),
        label: z.string().max(60),
        met: z.int().min(0),
        notConfirmed: z.int().min(0),
        short: z.int().min(0),
      }),
    )
    .max(12),
  status: pack.status,
  truncated: z.boolean(),
});
type ModelOutput = z.infer<typeof modelOutput>;

export const sourcingGetPack = defineAgentTool({
  description:
    "Read one candidate pack of the focused Role by id: its status, how many matches and near misses it holds, its requirements (an index, a label and how many candidates are met, not confirmed or short on each) and the first candidates as ids with the requirement indexes they are short on. The met, not confirmed and short counts cover only the first candidates the pack holds, and countedCandidates says how many; when countsAreSample is true that is fewer than matches plus nearMisses, so never state them as the whole pack. It never returns names or profile text; call candidate_get_profile for one candidate. Requirements that test a protected attribute are counted, not shown. A pack still being found is refused as not ready.",
  gates: [],
  input,
  modelOutput,
  name: "sourcing_get_pack",
  output,
  personalData: "candidate",
  resultKind: "sourcing_pack",
  run: async (ctx, request) => {
    const { roleId } = ctx.scope;
    if (roleId === null) {
      return {
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      };
    }
    const result = await loadSourcingPack(ctx.ports, {
      ...ctx.actor,
      packId: request.packId,
      roleId,
    });
    if (!result.ok) return failureResult(packFailures, result.error.code);
    const { pack: found } = result;
    return {
      data: {
        createdAt: found.createdAt.toISOString(),
        matchCandidates: found.matchCandidates.map((candidate) => ({
          band: candidate.band,
          candidateId: candidate.candidateId,
          initials: candidate.initials,
          personId: candidate.personId,
          verdicts: [...candidate.verdicts],
        })),
        matches: found.matches,
        nearMissCandidates: found.nearMissCandidates.map((candidate) => ({
          band: candidate.band,
          candidateId: candidate.candidateId,
          initials: candidate.initials,
          personId: candidate.personId,
          verdicts: [...candidate.verdicts],
        })),
        nearMisses: found.nearMisses,
        packId: found.packId,
        requirements: found.requirements.map((requirement) => ({
          id: requirement.id,
          label: requirement.label,
          protected: requirement.protected,
        })),
        roleId,
        runNumber: found.runNumber,
        status: found.status,
        threadId: found.threadId,
        threadNumber: found.threadNumber,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "role",
  subjects: (data) =>
    [...data.matchCandidates, ...data.nearMissCandidates].map(
      (candidate) => candidate.personId,
    ),
  tier: "read",
  toModel: (data) => {
    const visible = visibleRequirements(data.requirements);
    const everyone = [...data.matchCandidates, ...data.nearMissCandidates];
    const shortIndexes = (verdicts: readonly string[]) =>
      visible.flatMap(({ index, position }) =>
        verdicts[position] === "short" ? [index] : [],
      );
    const countOf = (position: number, verdict: string) =>
      everyone.filter((candidate) => candidate.verdicts[position] === verdict)
        .length;

    const model: ModelOutput = {
      countedCandidates: everyone.length,
      countsAreSample: everyone.length < data.matches + data.nearMisses,
      matchCandidates: data.matchCandidates
        .slice(0, maximumModelMatches)
        .map((candidate) => ({
          candidateId: candidate.candidateId,
          short: shortIndexes(candidate.verdicts),
        })),
      matches: data.matches,
      nearMissCandidates: data.nearMissCandidates
        .slice(0, maximumModelNearMisses)
        .map((candidate) => ({
          candidateId: candidate.candidateId,
          short: shortIndexes(candidate.verdicts),
        })),
      nearMisses: data.nearMisses,
      packId: data.packId,
      protectedRequirementCount: data.requirements.length - visible.length,
      requirements: visible.map(({ index, position, requirement }) => ({
        index,
        label: modelLabel(requirement.label),
        met: countOf(position, "met"),
        notConfirmed: countOf(position, "not_confirmed"),
        short: countOf(position, "short"),
      })),
      status: data.status,
      truncated:
        data.matchCandidates.length > maximumModelMatches ||
        data.nearMissCandidates.length > maximumModelNearMisses,
    };
    // Labels and ids leave little room in 4 KiB, so drop candidates from the
    // end, near misses first, until the projection fits.
    let fitted = model;
    while (
      jsonByteLength(fitted) > modelOutputByteLimit &&
      (fitted.nearMissCandidates.length > 0 ||
        fitted.matchCandidates.length > 0)
    ) {
      fitted =
        fitted.nearMissCandidates.length > 0
          ? {
              ...fitted,
              nearMissCandidates: fitted.nearMissCandidates.slice(0, -1),
              truncated: true,
            }
          : {
              ...fitted,
              matchCandidates: fitted.matchCandidates.slice(0, -1),
              truncated: true,
            };
    }
    return fitted;
  },
  version: 1,
});
