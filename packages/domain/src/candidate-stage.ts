import {
  candidateTransitionsFrom,
  type CandidatePipelineState,
} from "./candidate-pipeline.ts";

/**
 * The stages a Member records after the introduction. They are the existing
 * graph edges `introduced -> scheduled -> interviewing -> offer`; `offer` has
 * no successor until the outcome vocabulary is decided.
 */
export const candidateStageTargets = Object.freeze([
  "scheduled",
  "interviewing",
  "offer",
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
 * The one stage a candidacy in `current` can be recorded as next, or null when
 * it is not at the introduction or later, or has no successor.
 */
export function nextCandidateStage(
  current: CandidatePipelineState,
): CandidateStageTarget | null {
  return candidateTransitionsFrom(current).find(isCandidateStageTarget) ?? null;
}
