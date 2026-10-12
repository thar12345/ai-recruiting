import {
  candidateTransitionsFrom,
  type CandidatePipelineState,
} from "./candidate-pipeline.ts";

/**
 * What a Member records after the introduction: the stages
 * `introduced -> scheduled -> interviewing -> offer`, then the final outcome
 * (`hired`, `offer_declined` or `rejected_by_client`). All are existing graph
 * edges, and the three outcomes have no successor.
 */
export const candidateStageTargets = Object.freeze([
  "scheduled",
  "interviewing",
  "offer",
  "hired",
  "offer_declined",
  "rejected_by_client",
] as const);

export type CandidateStageTarget = (typeof candidateStageTargets)[number];

export const candidateStageReasonMaxLength = 1_000;

export type CandidateStageReasonResult =
  | Readonly<{ ok: true; value: string | null }>
  | Readonly<{ code: "text_too_long"; ok: false }>;

const boundaryWhitespacePattern = /^[\s\u0085]+|[\s\u0085]+$/gu;

export function isCandidateStageTarget(
  value: string,
): value is CandidateStageTarget {
  return (candidateStageTargets as readonly string[]).includes(value);
}

/**
 * Normalize the optional note the way the database door does (NFC, boundary
 * whitespace trimmed, blank means none) and bound it by characters.
 */
export function validateCandidateStageReason(
  input: string | null,
): CandidateStageReasonResult {
  if (input === null) return Object.freeze({ ok: true, value: null });
  const normalized = input
    .normalize("NFC")
    .replace(boundaryWhitespacePattern, "");
  if (normalized === "") return Object.freeze({ ok: true, value: null });
  if (Array.from(normalized).length > candidateStageReasonMaxLength) {
    return Object.freeze({ code: "text_too_long", ok: false });
  }
  return Object.freeze({ ok: true, value: normalized });
}

/**
 * Every target a candidacy in `current` can be recorded as next, in graph
 * declaration order (the next stage first, then the outcomes). Empty when it
 * is not at the introduction or later, or is at a terminal outcome.
 */
export function candidateStageTargetsFrom(
  current: CandidatePipelineState,
): readonly CandidateStageTarget[] {
  return candidateTransitionsFrom(current).filter(isCandidateStageTarget);
}
