import assert from "node:assert/strict";
import test from "node:test";

import type {
  ProfessionalSearchOutcome,
  ProfessionalSearchRequest,
} from "@provena/application";
import { buildSuppliedCandidateImportProfile } from "@provena/application";
import { sourcingProfessionalSearchProjectionV2 } from "@provena/contracts";
import {
  a5RankedSearchCanaryPlan,
  a5SearchCanaryPlan,
  a5SearchProjectionV2CanaryPlan,
  executeA5RankedSearchCanary,
  executeA5SearchCanary,
  executeA5SearchProjectionV2Canary,
  inspectA5ProjectionV2Rows,
  inspectA5SearchSemantics,
  type A5RankedSearchCanaryDependencies,
} from "./a5-search-canary-core.ts";

test("the V2 canary sends the compiler's exact V2 projection and sort at three rows", async () => {
  const plan = await a5SearchProjectionV2CanaryPlan();
  assert.deepEqual(plan.request.fields, [
    ...sourcingProfessionalSearchProjectionV2,
  ]);
  assert.equal(plan.request.limit, 3);
  assert.equal(plan.maximumMilliCredits, 90);
  assert.equal(plan.minimumCreditsRemaining, 200);
  assert.deepEqual(plan.request.sorts, [
    { field: "metadata.updated_at", order: "desc" },
    { field: "crustdata_person_id", order: "asc" },
  ]);
  assert.match(plan.requestChecksum, /^[0-9a-f]{64}$/u);
});

function projectionV2Harness(
  options: Readonly<{
    creditsUsedMilli?: number | null;
    preflightRefused?: boolean;
    profiles?: readonly unknown[];
  }> = {},
) {
  let claimed = false;
  const requests: ProfessionalSearchRequest[] = [];
  let balanceReads = 0;
  return {
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    now: () => Date.parse("2026-09-11T00:00:00Z"),
    openAccount: async () => {
      if (options.preflightRefused)
        throw new Error("PRIVATE_PREFLIGHT_SENTINEL");
      return {
        creditsRemaining: 250,
        entitledSearchFields: ["metadata.updated_at:granted"],
        readBalanceAfter: async () => {
          balanceReads += 1;
          return 249.97;
        },
        search: {
          provider: "crust" as const,
          search: async (request: ProfessionalSearchRequest) => {
            requests.push(request);
            return {
              ...accepted,
              metadata: {
                ...accepted.metadata,
                creditsUsedMilli:
                  options.creditsUsedMilli === undefined
                    ? (options.profiles?.length ?? 0) * 30
                    : options.creditsUsedMilli,
              },
              value: {
                ...accepted.value,
                profiles: [...(options.profiles ?? [])],
              },
            };
          },
        },
      };
    },
    requests,
    balanceReads: () => balanceReads,
  };
}

test("the V2 rows case keeps the compiler's fields and sort with only a broad title filter", async () => {
  const shape = await a5SearchProjectionV2CanaryPlan("projection_v2_shape");
  const rows = await a5SearchProjectionV2CanaryPlan("projection_v2_rows");
  assert.equal(rows.caseId, "projection_v2_rows");
  assert.deepEqual(rows.request.fields, shape.request.fields);
  assert.deepEqual(rows.request.sorts, shape.request.sorts);
  assert.equal(rows.request.limit, 3);
  assert.equal(rows.maximumMilliCredits, 90);
  assert.deepEqual(rows.request.filters, {
    op: "and",
    conditions: [
      {
        op: "or",
        conditions: [
          {
            field: "experience.employment_details.current.title",
            type: "[.]",
            value: "Software Engineer",
          },
          {
            field: "experience.employment_details.current.title",
            type: "[.]",
            value: "Platform Engineer",
          },
        ],
      },
    ],
  });
  assert.notEqual(rows.requestChecksum, shape.requestChecksum);
});

test("the V2 title case is a distinct reviewed request with the same fields and sort", async () => {
  const rows = await a5SearchProjectionV2CanaryPlan("projection_v2_rows");
  const title = await a5SearchProjectionV2CanaryPlan("projection_v2_title");
  assert.equal(title.caseId, "projection_v2_title");
  assert.deepEqual(title.request.fields, rows.request.fields);
  assert.deepEqual(title.request.sorts, rows.request.sorts);
  assert.equal(title.request.limit, 3);
  assert.deepEqual(title.request.filters, {
    op: "and",
    conditions: [
      {
        op: "or",
        conditions: [
          {
            field: "experience.employment_details.current.title",
            type: "[.]",
            value: "Senior Software Engineer",
          },
          {
            field: "experience.employment_details.current.title",
            type: "[.]",
            value: "Staff Software Engineer",
          },
        ],
      },
    ],
  });
  assert.notEqual(title.requestChecksum, rows.requestChecksum);
});

test("a refused balance preflight makes no paid Search", async () => {
  const plan = await a5SearchProjectionV2CanaryPlan();
  const dependencies = projectionV2Harness({ preflightRefused: true });
  const report = await executeA5SearchProjectionV2Canary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: "a".repeat(40),
      sourceSha: "a".repeat(40),
    },
    dependencies,
  );
  assert.equal(report.outcome, "account_preflight_refused_no_paid_call");
  assert.equal(report.calls, 0);
  assert.equal(dependencies.requests.length, 0);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
});

test("a quarantined V2 row blocks acceptance and reports only structural evidence", async () => {
  const plan = await a5SearchProjectionV2CanaryPlan();
  const dependencies = projectionV2Harness({
    profiles: [
      {
        crustdata_person_id: "PRIVATE_IDENTITY_SENTINEL",
        metadata: { updated_at: "PRIVATE_DATE_SENTINEL" },
      },
    ],
  });
  const command = {
    authorizedRequestChecksum: plan.requestChecksum,
    expectedSourceSha: "a".repeat(40),
    sourceSha: "a".repeat(40),
  };
  const report = await executeA5SearchProjectionV2Canary(command, dependencies);
  assert.equal(report.outcome, "acceptance_blocked");
  assert.equal("quarantined" in report && report.quarantined, 1);
  assert.equal(
    "creditsRemainingBefore" in report && report.creditsRemainingBefore,
    250,
  );
  assert.equal(
    "creditsRemainingAfter" in report && report.creditsRemainingAfter,
    249.97,
  );
  assert.equal(dependencies.balanceReads(), 1);
  assert.equal(dependencies.requests[0]?.limit, 3);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
  assert.equal(
    (await executeA5SearchProjectionV2Canary(command, dependencies)).outcome,
    "attempt_already_retained",
  );
  assert.equal(dependencies.requests.length, 1);
});

test("an empty V2 response cannot prove the projection shape", async () => {
  const plan = await a5SearchProjectionV2CanaryPlan();
  const report = await executeA5SearchProjectionV2Canary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: "a".repeat(40),
      sourceSha: "a".repeat(40),
    },
    projectionV2Harness(),
  );
  assert.equal(report.outcome, "acceptance_blocked");
  assert.equal("returned" in report && report.returned, 0);
});

test("raw V2 inspection records value kinds and key names without values", () => {
  const inspected = inspectA5ProjectionV2Rows([
    {
      basic_profile: {
        normalized_title: {
          department: "PRIVATE_DEPARTMENT_SENTINEL",
          matched_title: "PRIVATE_TITLE_SENTINEL",
        },
      },
      experience: {
        employment_details: {
          current: [
            {
              company_headcount_latest: 42,
              seniority_level: "PRIVATE_LEVEL_SENTINEL",
              years_at_company_raw: null,
            },
          ],
          past: [],
        },
      },
      metadata: { updated_at: "PRIVATE_DATE_SENTINEL" },
    },
    { profile_ranking: 7 },
  ]);
  assert.deepEqual(inspected.profile["metadata.updated_at"], {
    string: 1,
    absent: 1,
  });
  assert.deepEqual(inspected.profile["profile_ranking"], {
    absent: 1,
    number: 1,
  });
  const current = inspected.employment.current as {
    entries: number;
    fields: Record<string, Record<string, number>>;
  };
  assert.equal(current.entries, 1);
  assert.deepEqual(current.fields.seniority_level, { string: 1 });
  assert.deepEqual(current.fields.years_at_company_raw, { null: 1 });
  assert.deepEqual(current.fields.company_headcount_latest, { number: 1 });
  assert.deepEqual(inspected.normalizedTitleKeys, [
    "department",
    "matched_title",
  ]);
  assert.deepEqual(inspected.employmentKeys, [
    "company_headcount_latest",
    "seniority_level",
    "years_at_company_raw",
  ]);
  assert.doesNotMatch(JSON.stringify(inspected), /PRIVATE_/u);
});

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

const sha = "a".repeat(40);

function rankedHarness(
  overrides: Partial<{ credits: number | null; status: number }> = {},
) {
  let claimed = false;
  const posts: unknown[] = [];
  const credits = "credits" in overrides ? overrides.credits : 1_000;
  const dependencies: A5RankedSearchCanaryDependencies = {
    now: () => Date.parse("2026-09-12T00:00:00Z"),
    sleep: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    readAccountEndpoints: async () => ({
      status: 200,
      json: {
        api_version: "2025-11-01",
        token_limit_rpm: null,
        endpoints: [
          {
            path: "/person/search",
            status: "enabled",
            effective_rate_limit_rpm: 30,
            fields: {
              enabled: ["fit", "basic_profile.name", "search.query"],
              disabled: ["contact.personal_emails"],
            },
          },
          { path: "/person/enrich", status: "enabled" },
        ],
      },
    }),
    post: async (body) => {
      posts.push(body);
      return {
        status: overrides.status ?? 200,
        creditsMilli: 30,
        json: {
          profiles: [
            {
              crustdata_person_id: 42,
              fit: "strong",
              basic_profile: { name: "PRIVATE_NAME_SENTINEL" },
            },
            { crustdata_person_id: 7, fit: "PRIVATE_FIT_SENTINEL" },
          ],
          total_count: 1234,
          total_count_relation: "eq",
        },
      };
    },
  };
  return { dependencies, posts };
}

test("the ranked plan pins hybrid exact requests at three rows or fewer", async () => {
  const plan = await a5RankedSearchCanaryPlan();
  const first = plan.samples[0];
  assert.ok(first !== undefined && "search" in first.body);
  assert.equal(first.body.mode, "exact");
  assert.equal(first.body.search.mode, "hybrid");
  assert.ok(plan.samples.every((sample) => sample.body.limit <= 3));
  assert.ok(!("sorts" in first.body));
  assert.equal(plan.estimatedMaximumMilliCredits, 210);
  assert.equal(plan.reserveCredits, 200);
  assert.match(plan.requestChecksum, /^[0-9a-f]{64}$/u);
});

test("the ranked canary reports only closed tokens and refuses a replay", async () => {
  const plan = await a5RankedSearchCanaryPlan();
  const { dependencies, posts } = rankedHarness();
  const command = {
    authorizedRequestChecksum: plan.requestChecksum,
    expectedSourceSha: sha,
    sourceSha: sha,
  };
  const report = await executeA5RankedSearchCanary(command, dependencies);
  assert.equal(report.outcome, "operator_review_required");
  assert.equal(posts.length, plan.samples.length);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /PRIVATE_[A-Z_]+_SENTINEL/u);
  assert.match(serialized, /"strong":1/u);
  assert.match(serialized, /"other":1/u);
  assert.match(serialized, /"totalCountRelation":"eq"/u);
  assert.doesNotMatch(serialized, /personal_emails/u);
  const replay = await executeA5RankedSearchCanary(command, dependencies);
  assert.equal(replay.outcome, "attempt_already_retained");
  assert.equal(posts.length, plan.samples.length);
});

test("a ranked canary below the credit reserve makes no paid Search", async () => {
  const plan = await a5RankedSearchCanaryPlan();
  const { dependencies, posts } = rankedHarness({ credits: 150 });
  const report = await executeA5RankedSearchCanary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(posts.length, 0);
});

test("the first ranked packet keeps its reviewed checksum", async () => {
  const plan = await a5RankedSearchCanaryPlan("ranked_route_shape");
  assert.equal(
    plan.requestChecksum,
    "467f10b82225e8b302fb8e51e8139825d02cb8561ddb65e21777d40e192fb7ce",
  );
});

test("the aliased ranked packet sends adapter wire fields and no sort sample", async () => {
  const plan = await a5RankedSearchCanaryPlan("ranked_route_shape_aliased");
  assert.equal(plan.caseId, "ranked_route_shape_aliased");
  assert.deepEqual(
    plan.samples.map((sample) => sample.id),
    [
      "ranked_hybrid_exact_fit_field",
      "ranked_without_fit_field",
      "ranked_with_exclusions",
      "filter_only_total_count",
    ],
  );
  const fields = plan.samples[0]?.body.fields ?? [];
  assert.ok(fields.includes("basic_profile.profile_picture_permalink"));
  assert.ok(!fields.includes("professional_network.profile_picture_permalink"));
  assert.equal(plan.estimatedMaximumMilliCredits, 180);
  assert.notEqual(
    plan.requestChecksum,
    "467f10b82225e8b302fb8e51e8139825d02cb8561ddb65e21777d40e192fb7ce",
  );
});

test("a refused ranked sample reports only the provider's field names", async () => {
  const plan = await a5RankedSearchCanaryPlan("ranked_route_shape_aliased");
  const { dependencies } = rankedHarness();
  const refusing: A5RankedSearchCanaryDependencies = {
    ...dependencies,
    post: async () => ({
      status: 400,
      creditsMilli: 0,
      json: {
        error: {
          type: "invalid_request",
          message: "Invalid fields: example",
          metadata: [
            {
              available_fields: [
                "basic_profile.headline",
                "fit",
                "not a field name",
              ],
            },
          ],
        },
      },
    }),
  };
  const report = await executeA5RankedSearchCanary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      caseId: "ranked_route_shape_aliased",
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    refusing,
  );
  const [first] = report.calls;
  assert.deepEqual(first?.availableFields, ["basic_profile.headline", "fit"]);
});
