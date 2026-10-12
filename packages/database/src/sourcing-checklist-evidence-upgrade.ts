import type { SourcingChecklistEvidence } from "@provena/application";

/** The per-requirement evidence key schema v5 (PRO-316) added, null. v6
 * (PRO-343) added only the envelope's `evaluatorVersion`, not a per-requirement
 * key. */
const evidenceV5NullDetail = Object.freeze({ companyRoundOn: null });

/**
 * The eight per-requirement evidence keys schema v4 (PRO-308) added, all null.
 * Spread beneath a stored v1 to v3 detail so every reader sees the v6 shape;
 * a stored value for a key always wins over the null.
 */
const evidenceV4NullDetail = Object.freeze({
  ageBasis: null,
  companyHeadcount: null,
  companyStage: null,
  estimatedAge: null,
  graduationYear: null,
  inferredGender: null,
  stageMeasured: null,
  years: null,
});

/** The v2 keys schema v2 (S3) added, for a stored v1 row. */
const evidenceV2NullDetail = Object.freeze({
  definitionId: null,
  growthMeasured: null,
  growthPctPerYear: null,
});

/**
 * Upgrades stored v1 to v5 evidence to the v6 shape. `evaluatorVersion` is the
 * version to record for a row written before the evaluator was versioned:
 * null (unknown) for evidence read for display, or the version the caller can
 * vouch for when the row is about to be re-stored.
 */
export function upgradeChecklistEvidenceToV6(
  value: Readonly<Record<string, unknown>>,
  options: Readonly<{
    addJudgement: boolean;
    addV2Detail: boolean;
    evaluatorVersion: number | null;
  }>,
): SourcingChecklistEvidence {
  const requirements = (value.requirements as readonly unknown[]).map(
    (requirement) => {
      const record = requirement as Record<string, unknown>;
      const evidence = record.evidence as Record<string, unknown>;
      return {
        ...record,
        evidence: {
          ...evidenceV5NullDetail,
          ...evidenceV4NullDetail,
          ...(options.addV2Detail ? evidenceV2NullDetail : {}),
          ...evidence,
        },
        ...(options.addJudgement ? { judgement: null } : {}),
      };
    },
  );
  return {
    ...value,
    evaluatorVersion: options.evaluatorVersion,
    ...(options.addJudgement ? { judgement: { state: "none" } } : {}),
    requirements,
    schemaVersion: 6,
  } as unknown as SourcingChecklistEvidence;
}
