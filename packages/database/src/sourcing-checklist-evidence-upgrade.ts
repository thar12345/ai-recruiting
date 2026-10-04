import type { SourcingChecklistEvidence } from "@provena/application";

/** The per-requirement evidence key schema v5 (PRO-316) added, null. */
const evidenceV5NullDetail = Object.freeze({ companyRoundOn: null });

/**
 * The eight per-requirement evidence keys schema v4 (PRO-308) added, all null.
 * Spread beneath a stored v1 to v3 detail so every reader sees the v5 shape;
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

export function upgradeChecklistEvidenceToV5(
  value: Readonly<Record<string, unknown>>,
  options: Readonly<{ addJudgement: boolean; addV2Detail: boolean }>,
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
    ...(options.addJudgement ? { judgement: { state: "none" } } : {}),
    requirements,
    schemaVersion: 5,
  } as unknown as SourcingChecklistEvidence;
}
