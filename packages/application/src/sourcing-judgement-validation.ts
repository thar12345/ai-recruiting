import {
  sourcingProfileJudgementProfileSchema,
  type SourcingProfileJudgementOutput,
} from "@provena/contracts";

/** Closed, content-free reasons. Never copy provider values or Zod messages here. */
export const sourcingJudgementDiagnosticCodes = [
  "malformed_json",
  "invalid_envelope",
  "invalid_profile_shape",
  "missing_profile_refs",
  "duplicate_profile_refs",
  "unexpected_profile_refs",
  "missing_criteria",
  "duplicate_criteria",
  "unexpected_criteria",
  "invalid_verdict",
  "response_incomplete",
  "attempt_expired",
] as const;

export type SourcingJudgementDiagnosticCode =
  (typeof sourcingJudgementDiagnosticCodes)[number];

export type SourcingJudgementDiagnostics = Readonly<{
  expectedCount: number;
  validCount: number;
  missingCount: number;
  invalidCount: number;
  reasons: Partial<Record<SourcingJudgementDiagnosticCode, number>>;
}>;

type ValidProfile = SourcingProfileJudgementOutput["profiles"][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A complete profile is the only provider value that may reach blending. */
export function validateSourcingJudgementOutput(
  output: unknown,
  expectedRefs: readonly string[],
  criterionCount: number,
): Readonly<{
  diagnostics: SourcingJudgementDiagnostics;
  profiles: readonly ValidProfile[];
}> {
  if (
    expectedRefs.length < 1 ||
    expectedRefs.length > 25 ||
    new Set(expectedRefs).size !== expectedRefs.length ||
    !Number.isSafeInteger(criterionCount) ||
    criterionCount < 1 ||
    criterionCount > 12
  ) {
    throw new Error("invalid_sourcing_judgement_validation_request");
  }
  const reasonCounts: Partial<Record<SourcingJudgementDiagnosticCode, number>> =
    {};
  const add = (code: SourcingJudgementDiagnosticCode, count = 1) => {
    reasonCounts[code] = Math.min(25, (reasonCounts[code] ?? 0) + count);
  };
  const expected = new Set(expectedRefs);
  const valid: ValidProfile[] = [];
  const invalid = new Set<string>();
  if (
    !isRecord(output) ||
    Object.keys(output).length !== 1 ||
    !Array.isArray(output.profiles) ||
    output.profiles.length < 1 ||
    output.profiles.length > 100
  ) {
    add("invalid_envelope");
  } else {
    const refEntries = new Map<string, unknown[]>();
    for (const entry of output.profiles) {
      const ref = isRecord(entry) ? entry.ref : undefined;
      if (typeof ref !== "string" || !expected.has(ref)) {
        add("unexpected_profile_refs");
        continue;
      }
      const entries = refEntries.get(ref) ?? [];
      entries.push(entry);
      refEntries.set(ref, entries);
    }
    for (const ref of expectedRefs) {
      const entries = refEntries.get(ref);
      if (entries === undefined) {
        add("missing_profile_refs");
        continue;
      }
      if (entries.length !== 1) {
        add("duplicate_profile_refs");
        invalid.add(ref);
        continue;
      }
      const parsed = sourcingProfileJudgementProfileSchema.safeParse(
        entries[0],
      );
      if (!parsed.success) {
        add("invalid_profile_shape");
        if (
          isRecord(entries[0]) &&
          Array.isArray(entries[0].assessments) &&
          entries[0].assessments.some(
            (assessment: unknown) =>
              isRecord(assessment) &&
              typeof assessment.verdict === "string" &&
              !["met", "partly", "not", "not_enough_evidence"].includes(
                assessment.verdict,
              ),
          )
        )
          add("invalid_verdict");
        invalid.add(ref);
        continue;
      }
      const indices = parsed.data.assessments.map(
        (assessment) => assessment.criterion,
      );
      const unique = new Set(indices);
      if (unique.size !== indices.length) add("duplicate_criteria");
      if (indices.some((index) => index >= criterionCount))
        add("unexpected_criteria");
      if (
        unique.size < criterionCount ||
        Array.from({ length: criterionCount }, (_, index) => index).some(
          (index) => !unique.has(index),
        )
      )
        add("missing_criteria");
      if (
        unique.size !== criterionCount ||
        indices.length !== criterionCount ||
        indices.some((index) => index >= criterionCount)
      ) {
        invalid.add(ref);
        continue;
      }
      valid.push(parsed.data);
    }
  }
  const missingCount = expectedRefs.length - valid.length;
  return Object.freeze({
    diagnostics: Object.freeze({
      expectedCount: expectedRefs.length,
      validCount: valid.length,
      missingCount,
      invalidCount: invalid.size,
      reasons: Object.freeze(reasonCounts),
    }),
    profiles: Object.freeze(valid),
  });
}
