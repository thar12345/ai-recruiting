import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSuppliedCandidateImportProfile,
  type CandidateImportLookupResult,
} from "@provena/application";
import {
  a5ImportCanaryPlan,
  executeA5ImportCanary,
} from "./a5-import-canary-core.ts";
const plan = a5ImportCanaryPlan(
  "PRIVATE_NAME_SENTINEL",
  "PRIVATE_COMPANY_SENTINEL",
);
const row = {
  fullName: plan.input.fullName,
  company: plan.input.company,
  linkedInUrl: null,
  location: null,
  title: "Engineer",
  profileText: "Synthetic professional evidence.",
};
const profile = buildSuppliedCandidateImportProfile(row)!;
const command = {
  plan,
  sourceSha: "a".repeat(40),
  expectedSourceSha: "a".repeat(40),
  authorizedRequestChecksum: plan.requestChecksum,
};
const receipt = {
  requestHash: plan.requestChecksum,
  endpoint: "search" as const,
  requestCardinality: 2 as const,
  maximumCreditsMilli: 60 as const,
  providerDispatched: true,
  creditsUsedMilli: 60,
  usageOutcome: "known" as const,
  totalCount: 2,
  cursorState: "provider_exhausted" as const,
  evidence: { profiles: [profile] },
  evidenceChecksum: "b".repeat(64),
  providerRequestId: "PRIVATE_REQUEST_SENTINEL",
};
function harness(result?: CandidateImportLookupResult) {
  let calls = 0;
  let claimed = false;
  return {
    now: () => Date.parse("2026-09-10T00:00:00Z"),
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    createLookup: async () => ({
      lookupExactNameAndCompany: async (input: unknown) => {
        calls += 1;
        assert.deepEqual(input, plan.input);
        if (result === undefined) throw new Error("PRIVATE_ERROR_SENTINEL");
        return result;
      },
    }),
    calls: () => calls,
  };
}
test("one two-record lookup reports ambiguity and exact billing without private evidence", async () => {
  const dependencies = harness({
    receipt,
    observation: {
      outcome: "found",
      candidates: [profile, profile],
      cursorState: "provider_exhausted",
      totalCount: 2,
    },
  });
  const result = await executeA5ImportCanary(command, dependencies);
  assert.equal(result.outcome, "operator_assessment_required");
  assert.equal("resolution" in result && result.resolution, "ambiguous");
  assert.equal(dependencies.calls(), 1);
  assert.doesNotMatch(
    JSON.stringify(result),
    /PRIVATE_|profiles|Synthetic professional/,
  );
  assert.equal(
    (await executeA5ImportCanary(command, dependencies)).outcome,
    "attempt_already_retained",
  );
  assert.equal(dependencies.calls(), 1);
});
test("checksum mismatch performs no lookup", async () => {
  const dependencies = harness();
  assert.equal(
    (
      await executeA5ImportCanary(
        { ...command, authorizedRequestChecksum: "c".repeat(64) },
        dependencies,
      )
    ).outcome,
    "authorization_mismatch",
  );
  assert.equal(dependencies.calls(), 0);
});
test("uncertain dispatch is retained without serializing raw provider errors", async () => {
  const dependencies = harness();
  const result = await executeA5ImportCanary(command, dependencies);
  assert.equal(result.outcome, "dispatch_or_configuration_unknown");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
  assert.equal(
    (await executeA5ImportCanary(command, dependencies)).outcome,
    "attempt_already_retained",
  );
});
for (const credits of [null, 61, 30])
  test(`billing ${credits} cannot pass a two-record response`, async () => {
    const dependencies = harness({
      receipt: {
        ...receipt,
        creditsUsedMilli: credits,
        usageOutcome: credits === null ? "unknown" : "known",
      },
      observation: {
        outcome: "found",
        candidates: [profile, profile],
        cursorState: "provider_exhausted",
        totalCount: 2,
      },
    });
    assert.equal(
      (await executeA5ImportCanary(command, dependencies)).outcome,
      "billing_or_shape_unverified",
    );
  });
test("incomplete one-row response is never claimed as a unique match", async () => {
  const dependencies = harness({
    receipt: {
      ...receipt,
      creditsUsedMilli: 30,
      cursorState: "more_available",
    },
    observation: {
      outcome: "found",
      candidates: [profile],
      cursorState: "more_available",
      totalCount: 2,
    },
  });
  const result = await executeA5ImportCanary(command, dependencies);
  assert.equal("resolution" in result && result.resolution, "ambiguous");
});
