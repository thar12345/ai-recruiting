import assert from "node:assert/strict";
import test from "node:test";

import type {
  ProfessionalSearchOutcome,
  ProfessionalSearchRequest,
} from "@provena/application";
import { buildSuppliedCandidateImportProfile } from "@provena/application";
import {
  a5SearchCanaryPlan,
  executeA5SearchCanary,
  inspectA5SearchSemantics,
} from "./a5-search-canary-core.ts";

const plan = a5SearchCanaryPlan("search_semantics");
const command = {
  authorizedRequestChecksum: plan.requestChecksum,
  caseId: "search_semantics" as const,
  expectedSourceSha: "a".repeat(40),
  sourceSha: "a".repeat(40),
};
const accepted: Extract<ProfessionalSearchOutcome, { outcome: "accepted" }> = {
  dispatched: true,
  metadata: {
    creditsUsedMilli: 0,
    privateRequestId: "PRIVATE_REQUEST_SENTINEL",
    rateRemaining: null,
    retryAfterMs: null,
  },
  outcome: "accepted",
  value: {
    cursorState: "provider_exhausted",
    nextCursor: null,
    profiles: [],
    responseBytes: 2,
    responseChecksum: "b".repeat(64),
    totalCount: 0,
  },
};
function harness(
  outcome: ProfessionalSearchOutcome = accepted,
  throws = false,
) {
  let claimed = false;
  let selections = 0;
  const requests: ProfessionalSearchRequest[] = [];
  return {
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    createSearch: async () => {
      selections += 1;
      return {
        provider: "crust" as const,
        search: async (request: ProfessionalSearchRequest) => {
          requests.push(request);
          if (throws) throw new Error("PRIVATE_PROFILE_SENTINEL");
          return outcome;
        },
      };
    },
    now: () => Date.parse("2026-09-10T00:00:00Z"),
    requests,
    selections: () => selections,
    claimed: () => claimed,
  };
}

test("requires the exact reviewed source and request before credential selection", async () => {
  const dependencies = harness();
  const report = await executeA5SearchCanary(
    { ...command, expectedSourceSha: "c".repeat(40) },
    dependencies,
  );
  assert.equal(report.outcome, "authorization_mismatch");
  assert.equal(report.calls, 0);
  assert.equal(dependencies.claimed(), false);
  assert.equal(dependencies.selections(), 0);
});

test("retains one attempt and cannot replay or paginate it", async () => {
  const dependencies = harness({
    ...accepted,
    value: { ...accepted.value, nextCursor: "PRIVATE_CURSOR_SENTINEL" },
  });
  const first = await executeA5SearchCanary(command, dependencies);
  assert.equal(first.outcome, "operator_semantic_review_required");
  assert.equal(first.calls, 1);
  assert.equal(
    "continuationPresent" in first && first.continuationPresent,
    true,
  );
  const second = await executeA5SearchCanary(command, dependencies);
  assert.equal(second.outcome, "attempt_already_retained");
  assert.equal(second.calls, 0);
  assert.equal(dependencies.requests.length, 1);
  assert.equal(dependencies.requests[0]?.limit, 5);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_|Bearer/u);
});
for (const creditsUsedMilli of [null, 150]) {
  test(`blocks unknown or unreconciled billing (${creditsUsedMilli})`, async () => {
    const dependencies = harness({
      ...accepted,
      metadata: { ...accepted.metadata, creditsUsedMilli },
    });
    const report = await executeA5SearchCanary(command, dependencies);
    assert.equal(report.outcome, "acceptance_blocked");
    assert.equal(
      "actualMilliCredits" in report && report.actualMilliCredits,
      creditsUsedMilli,
    );
    assert.equal(dependencies.requests.length, 1);
  });
}

test("retains dispatch uncertainty without serializing the thrown error", async () => {
  const dependencies = harness(accepted, true);
  const report = await executeA5SearchCanary(command, dependencies);
  assert.equal(report.outcome, "dispatch_or_configuration_unknown");
  assert.equal(report.calls, null);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
  assert.equal(
    (await executeA5SearchCanary(command, dependencies)).outcome,
    "attempt_already_retained",
  );
  assert.equal(dependencies.requests.length, 1);
});

test("refuses over-cardinality before normalizing source profiles", async () => {
  const dependencies = harness({
    ...accepted,
    value: {
      ...accepted.value,
      profiles: Array(6).fill("PRIVATE_PROFILE_SENTINEL"),
    },
  });
  const report = await executeA5SearchCanary(command, dependencies);
  assert.equal(report.outcome, "cardinality_exceeded");
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
});

function semanticProfile() {
  const profile = buildSuppliedCandidateImportProfile({
    fullName: "Synthetic Canary",
    company: "Synthetic Company",
    title: "Platform Engineer",
    profileText: "Synthetic professional evidence",
    location: null,
    linkedInUrl: null,
  });
  if (profile === null || profile.currentEmployment[0] === undefined)
    throw new Error("Invalid synthetic fixture");
  const job = profile.currentEmployment[0];
  return {
    ...profile,
    headline: {
      ...profile.headline,
      availability: "present" as const,
      value: "Platform Engineer",
    },
    currentEmployment: [
      {
        ...job,
        companyHeadcount: {
          ...job.companyHeadcount,
          availability: "present" as const,
          value: 100,
        },
        startDate: {
          ...job.startDate,
          availability: "present" as const,
          value: { precision: "day" as const, value: "2023-01-01" },
        },
      },
    ],
    collectionEvidence: {
      ...profile.collectionEvidence,
      currentEmployment: {
        ...profile.collectionEvidence.currentEmployment,
        truncated: false,
        originalCount: 1,
      },
    },
  };
}

test("semantic review correlates title, size and tenure within the same job", () => {
  const profile = semanticProfile();
  const first = profile.currentEmployment[0]!;
  const split = {
    ...profile,
    currentEmployment: [
      {
        ...first,
        companyHeadcount: { ...first.companyHeadcount, value: 5000 },
      },
      {
        ...first,
        title: {
          ...first.title,
          availability: "present" as const,
          value: "Accountant",
        },
      },
    ],
    collectionEvidence: {
      ...profile.collectionEvidence,
      currentEmployment: {
        ...profile.collectionEvidence.currentEmployment,
        originalCount: 2,
      },
    },
  };
  assert.deepEqual(
    inspectA5SearchSemantics([profile, split])
      .sameEmploymentTitleAlternativeTenureAndSize,
    { matched: 1, contradicted: 1, unverified: 0 },
  );
});

test("partial dates and truncated collections preserve unverified semantics", () => {
  const profile = semanticProfile();
  const first = profile.currentEmployment[0]!;
  const uncertain = {
    ...profile,
    currentEmployment: [
      {
        ...first,
        startDate: {
          ...first.startDate,
          value: { precision: "year" as const, value: "2024" },
        },
      },
    ],
  };
  const truncated = {
    ...profile,
    currentEmployment: [],
    collectionEvidence: {
      ...profile.collectionEvidence,
      currentEmployment: {
        ...profile.collectionEvidence.currentEmployment,
        truncated: true,
      },
    },
  };
  assert.deepEqual(
    inspectA5SearchSemantics([uncertain, truncated])
      .sameEmploymentTitleAlternativeTenureAndSize,
    { matched: 0, contradicted: 0, unverified: 2 },
  );
});

test("headline negation is checked but location labels cannot prove radius", () => {
  const profile = semanticProfile();
  const result = inspectA5SearchSemantics([
    {
      ...profile,
      headline: { ...profile.headline, value: "Platform Engineering Intern" },
    },
  ]);
  assert.deepEqual(result.headlineExclusion, {
    matched: 0,
    contradicted: 1,
    unverified: 0,
  });
  assert.equal(result.radius, "unverified_without_coordinate_evidence");
  assert.doesNotMatch(
    JSON.stringify(result),
    /Synthetic Canary|Platform Engineering Intern/,
  );
});
