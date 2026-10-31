import {
  coarsenInstantToDay,
  coarsenInstantToMonth,
  coarsenPartialDateToMonth,
  createTrainingDatasetPseudonymizer,
  filterTrainingDatasetDecisionContext,
  filterTrainingDatasetStructuredFeedback,
  generalizeRareTrainingDatasetTitles,
  normalizeTrainingDatasetTitle,
  overlayTrainingDatasetProfile,
  partitionTrainingDatasetEvidence,
  partitionTrainingDatasetStrategyFilters,
  projectTrainingDatasetJudgeOutput,
  pseudonymizeTrainingDatasetEmployerKeys,
  scrubTrainingDatasetFreeText,
  trainingDatasetEntityScopes,
  trainingDatasetRedactionVersion,
  trainingDatasetScrubTerms,
  trainingDatasetSeniorityClass,
  trainingDatasetSplitForRole,
  type HmacSha256Hex,
  type PartialCalendarDate,
  type TrainingDatasetEntityScope,
  type TrainingDatasetScrubSubject,
} from "../src/index.ts";

/**
 * A deterministic stand-in for HMAC-SHA256: eight seeded FNV-1a rounds, 64
 * hex characters. The domain package cannot load `node:crypto` and WebCrypto
 * is asynchronous, so the real HMAC is the export script's to test; the
 * redaction rules only depend on the digest being stable lowercase hex.
 */
export function syntheticHmac(key: string): HmacSha256Hex {
  return (message) => {
    let digest = "";
    for (let round = 0; round < 8; round += 1) {
      let hash = (0x811c9dc5 ^ round) >>> 0;
      for (const character of `${key}\u0000${String(round)}\u0000${message}`) {
        hash ^= character.codePointAt(0) ?? 0;
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      digest += hash.toString(16).padStart(8, "0");
    }
    return digest;
  };
}

export type RedactionFixtureInput = Readonly<{
  decisionContexts: readonly unknown[];
  evidence: Readonly<{
    cases: readonly Readonly<{ json: unknown; label: string }>[];
    subject: TrainingDatasetScrubSubject;
  }>;
  freeText: Readonly<{
    subject: TrainingDatasetScrubSubject;
    texts: readonly (string | null)[];
  }>;
  hmacKey: string;
  instants: readonly (string | null)[];
  judgeOutputs: readonly unknown[];
  partialDates: readonly (Readonly<{
    precision: string;
    value: string;
  }> | null)[];
  profiles: readonly Readonly<{
    countryCode: string | null;
    stored: unknown;
    scrubSubject: TrainingDatasetScrubSubject;
    subject: string;
  }>[];
  pseudonyms: readonly Readonly<{ id: string; scope: string }>[];
  roleIds: readonly string[];
  strategyFilters: Readonly<{
    filtersJson: unknown;
    subject: TrainingDatasetScrubSubject;
  }>;
  strategyFiltersV2: Readonly<{
    filtersJson: unknown;
    subject: TrainingDatasetScrubSubject;
  }>;
  structuredFeedback: readonly unknown[];
  titles: readonly (string | null)[];
}>;

function entityScope(value: string): TrainingDatasetEntityScope {
  const scope = trainingDatasetEntityScopes.find((known) => known === value);
  if (scope === undefined) throw new TypeError(`unknown scope ${value}`);
  return scope;
}

function partialDate(
  value: RedactionFixtureInput["partialDates"][number],
): PartialCalendarDate | null {
  if (value === null) return null;
  if (
    value.precision !== "day" &&
    value.precision !== "month" &&
    value.precision !== "year"
  ) {
    throw new TypeError("unknown precision");
  }
  return { precision: value.precision, value: value.value };
}

/** Every redaction rule applied to the fixture, in one JSON-serialisable value. */
export function runRedactionFixture(input: RedactionFixtureInput): unknown {
  const hmac = syntheticHmac(input.hmacKey);
  const pseudonymize = createTrainingDatasetPseudonymizer(hmac);

  const profileOverlays = input.profiles.map((entry) => ({
    overlay: overlayTrainingDatasetProfile(
      entry.stored,
      entry.countryCode,
      trainingDatasetScrubTerms(entry.scrubSubject),
    ),
    subject: pseudonymize("person", entry.subject),
  }));
  const generalized = generalizeRareTrainingDatasetTitles(
    profileOverlays.map(({ overlay, subject }) => ({
      profile: overlay.profile,
      subject,
    })),
  );

  const strategyTerms = trainingDatasetScrubTerms(
    input.strategyFilters.subject,
  );
  const strategy = partitionTrainingDatasetStrategyFilters(
    input.strategyFilters.filtersJson,
    strategyTerms,
  );
  const strategyV2 = partitionTrainingDatasetStrategyFilters(
    input.strategyFiltersV2.filtersJson,
    trainingDatasetScrubTerms(input.strategyFiltersV2.subject),
  );
  const evidenceTerms = trainingDatasetScrubTerms(input.evidence.subject);
  const freeTextTerms = trainingDatasetScrubTerms(input.freeText.subject);

  return {
    redactionVersion: trainingDatasetRedactionVersion,
    pseudonyms: input.pseudonyms.map(({ id, scope }) =>
      pseudonymize(entityScope(scope), id),
    ),
    splits: input.roleIds.map((roleId) =>
      trainingDatasetSplitForRole(hmac, roleId),
    ),
    days: input.instants.map(coarsenInstantToDay),
    months: input.instants.map(coarsenInstantToMonth),
    partialDates: input.partialDates.map((date) =>
      coarsenPartialDateToMonth(partialDate(date)),
    ),
    titles: input.titles.map((title) => {
      const normalized = normalizeTrainingDatasetTitle(title);
      return {
        normalized,
        seniority:
          normalized === null
            ? null
            : trainingDatasetSeniorityClass(normalized),
      };
    }),
    freeText: input.freeText.texts.map((text) =>
      scrubTrainingDatasetFreeText(text, freeTextTerms),
    ),
    profiles: {
      pastTitlesSuppressed: generalized.pastTitlesSuppressed,
      profiles: generalized.profiles.map((profile) =>
        pseudonymizeTrainingDatasetEmployerKeys(profile, hmac),
      ),
      scrubbedFieldCounts: profileOverlays.map(
        ({ overlay }) => overlay.scrubbedFieldCount,
      ),
      titlesGeneralized: generalized.titlesGeneralized,
    },
    strategyFilters: strategy,
    strategyFiltersV2: strategyV2,
    evidence: input.evidence.cases.map(({ json, label }) => ({
      label,
      partition: partitionTrainingDatasetEvidence(
        json,
        strategy.audit.requirementIds,
        evidenceTerms,
      ),
    })),
    decisionContexts: input.decisionContexts.map((json) =>
      filterTrainingDatasetDecisionContext(json, pseudonymize),
    ),
    structuredFeedback: input.structuredFeedback.map((json) =>
      filterTrainingDatasetStructuredFeedback(json, pseudonymize),
    ),
    judgeOutputs: input.judgeOutputs.map(projectTrainingDatasetJudgeOutput),
  };
}
