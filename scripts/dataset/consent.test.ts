import assert from "node:assert/strict";
import test from "node:test";

import {
  decideTrainingDatasetConsent,
  trainingDatasetRowConsented,
  trainingDatasetSampleConsented,
} from "./consent.js";

const companyA = "00000000-0000-4000-8000-00000000000a";
const companyB = "00000000-0000-4000-8000-00000000000b";
const companyC = "00000000-0000-4000-8000-00000000000c";

function decision(
  id: string,
  company: string,
  atDecision: boolean,
  atSnapshot: boolean,
) {
  return {
    id,
    selection_company_id: company,
    selection_consent_allowed: atDecision,
    selection_consent_at_snapshot: atSnapshot,
  };
}

test("admits a decision only when allowed when made and at the snapshot", () => {
  const outcome = decideTrainingDatasetConsent([
    decision("d3", companyA, true, true),
    decision("d1", companyA, true, true),
    // Allowed when made, denied since: Q1 removes the whole Company.
    decision("d2", companyB, true, false),
    decision("d4", companyB, true, false),
    // Never allowed.
    decision("d5", companyC, false, true),
    decision("d6", companyA, false, true),
  ]);
  assert.deepEqual(outcome.admittedDecisionIds, ["d1", "d3"]);
  assert.deepEqual(outcome.includedCompanyIds, [companyA]);
  assert.equal(outcome.companiesDeniedAtSnapshot, 1);
  assert.equal(outcome.excludedCompanyCount, 2);
  assert.equal(outcome.decisionsExcludedByConsent, 4);
});

test("checks outcome rows at their own instant and samples at draw and snapshot", () => {
  assert.equal(
    trainingDatasetRowConsented({ selection_consent_allowed: true }),
    true,
  );
  assert.equal(
    trainingDatasetRowConsented({ selection_consent_allowed: false }),
    false,
  );
  assert.equal(
    trainingDatasetSampleConsented({
      selection_consent_allowed: true,
      selection_consent_at_snapshot: false,
    }),
    false,
  );
  assert.equal(
    trainingDatasetSampleConsented({
      selection_consent_allowed: false,
      selection_consent_at_snapshot: true,
    }),
    false,
  );
  assert.equal(
    trainingDatasetSampleConsented({
      selection_consent_allowed: true,
      selection_consent_at_snapshot: true,
    }),
    true,
  );
});

test("fails closed when a consent answer is missing", () => {
  assert.throws(() =>
    decideTrainingDatasetConsent([
      {
        id: "d1",
        selection_company_id: companyA,
        selection_consent_allowed: null,
      },
    ]),
  );
  assert.throws(() => trainingDatasetRowConsented({}));
});
