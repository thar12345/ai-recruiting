import assert from "node:assert/strict";
import test from "node:test";

import type {
  SourcingPersonEnrichOutcome,
  SourcingPersonEnrichPort,
} from "@provena/application";

import {
  a5PersonEnrichCanaryAccountRefusal,
  a5PersonEnrichCanaryPlan,
  contactKeyPaths,
  describeA5PersonEnrichShape,
  executeA5PersonEnrichCanary,
  type A5PersonEnrichAccountObservation,
} from "./a5-person-enrich-canary-core.ts";

const profileUrl = "https://www.linkedin.com/in/private-profile-sentinel";

function json(body: unknown, credits: string | null = null) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      ...(credits === null ? {} : { "x-credits-used": credits }),
    },
  });
}

function account(creditsRemaining: number) {
  return {
    api_version: "2025-11-01",
    token_limit_rpm: null,
    endpoints: [
      {
        path: "/person/enrich",
        status: "enabled",
        effective_rate_limit_rpm: 15,
        base_credits: 1,
        premium_fields: [{ field: "dev_platform_profiles", credits: 1 }],
        fields: {
          enabled: [
            "dev_platform_profiles.email",
            "dev_platform_profiles.total_stars",
            "basic_profile.summary",
          ],
          disabled: ["certifications"],
        },
      },
      {
        path: "/person/search",
        status: "enabled",
        effective_rate_limit_rpm: 30,
      },
    ],
    credits: creditsRemaining,
  };
}

function fetchFor(creditsRemaining: number) {
  const calls: string[] = [];
  const fetchApi: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/account/endpoints"))
      return json(account(creditsRemaining));
    if (url.endsWith("/account/credits"))
      return json({ account: { credits: creditsRemaining } });
    if (url.endsWith("/person/search"))
      return json(
        {
          profiles: [
            {
              crustdata_person_id: 4242,
              social_handles: {
                professional_network_identifier: { profile_url: profileUrl },
              },
            },
          ],
        },
        "0.03",
      );
    return json([], "1");
  };
  return { calls, fetchApi };
}

const person = {
  crustdata_person_id: 4242,
  basic_profile: {
    name: "PRIVATE_NAME_SENTINEL",
    headline: "Engineer",
    summary: "Builds systems. Leads a team.",
  },
  social_handles: {
    professional_network_identifier: { profile_url: profileUrl },
  },
  experience: { employment_details: { current: [], past: [] } },
};

function port(outcome: SourcingPersonEnrichOutcome): SourcingPersonEnrichPort {
  return { provider: "crust", enrich: async () => outcome };
}

const accepted: SourcingPersonEnrichOutcome = {
  outcome: "accepted",
  dispatched: true,
  metadata: {
    creditsUsedMilli: 1000,
    privateRequestId: "PRIVATE_REQUEST_SENTINEL",
    rateRemaining: 14,
    retryAfterMs: null,
  },
  value: {
    matchStatus: "matched",
    personData: person,
    responseBytes: 900,
    responseChecksum: "a".repeat(64),
  },
};

function dependencies(
  options: Readonly<{
    creditsRemaining?: number;
    outcome?: SourcingPersonEnrichOutcome;
  }> = {},
) {
  let claimed = false;
  const http = fetchFor(options.creditsRemaining ?? 300);
  return {
    http,
    value: {
      claim: async () => {
        if (claimed) return false;
        claimed = true;
        return true;
      },
      now: () => Date.parse("2026-09-12T00:00:00Z"),
      wait: async () => undefined,
      fetchApi: http.fetchApi,
      loadApiKey: async () => "synthetic-key",
      createPersonEnrich: async () => port(options.outcome ?? accepted),
      normalizers: async () => {
        const {
          normalizeSourcingDevPlatformEvidence,
          normalizeSourcingEnrichedProfile,
        } = await import("@provena/application");
        return {
          devPlatform: normalizeSourcingDevPlatformEvidence,
          profile: normalizeSourcingEnrichedProfile,
        };
      },
    },
  };
}

test("plans pin every paid case to a bounded, stable request checksum", () => {
  const profile = a5PersonEnrichCanaryPlan("person_enrich_profile");
  const devPlatform = a5PersonEnrichCanaryPlan("person_enrich_dev_platform");
  const account = a5PersonEnrichCanaryPlan("person_enrich_account");
  assert.equal(account.maximumMilliCredits, 0);
  assert.equal(account.journaled, false);
  assert.equal(profile.maximumMilliCredits, 3_090);
  assert.equal(devPlatform.maximumMilliCredits, 2_060);
  assert.equal(profile.journaled && devPlatform.journaled, true);
  assert.equal(
    profile.requestChecksum,
    a5PersonEnrichCanaryPlan("person_enrich_profile").requestChecksum,
  );
  assert.notEqual(profile.requestChecksum, devPlatform.requestChecksum);
  assert.doesNotMatch(JSON.stringify(profile.request), /contact|social_posts/u);
});

test("shape descriptions and contact scans carry key paths only", () => {
  const shape = describeA5PersonEnrichShape([
    {
      match_status: "matched",
      matched_on: profileUrl,
      matches: [{ person_data: person }],
    },
  ]);
  const serialized = JSON.stringify(shape);
  assert.doesNotMatch(serialized, /PRIVATE_NAME_SENTINEL|private-profile/u);
  assert.deepEqual(shape["[].match_status"], ["token:matched"]);
  assert.deepEqual(shape["[].matched_on"], ["url"]);
  assert.deepEqual(
    contactKeyPaths({ a: { contact: { personal_emails: [] } } }),
    ["a.contact", "a.contact.personal_emails"],
  );
});

test("account admission refuses below the acceptance reserve", () => {
  const observation: A5PersonEnrichAccountObservation = {
    apiVersionMatches: true,
    tokenLimitRpm: null,
    personEnrich: {
      path: "/person/enrich",
      status: "enabled",
      effectiveRateLimitRpm: 15,
      fieldsEnabled: [],
      fieldsDisabled: [],
      cost: { baseCredits: 1, premium: [] },
    },
    personSearch: { status: "enabled", effectiveRateLimitRpm: 30 },
    devPlatformFields: { enabled: [], disabled: [], identifyingCandidates: [] },
    discoveryBilled: false,
    creditsRemaining: 203,
    httpStatuses: [200, 200],
  };
  assert.equal(
    a5PersonEnrichCanaryAccountRefusal(observation, 3_090),
    "credits_below_reserve",
  );
  assert.equal(
    a5PersonEnrichCanaryAccountRefusal(
      { ...observation, creditsRemaining: 250 },
      3_090,
    ),
    null,
  );
  assert.equal(
    a5PersonEnrichCanaryAccountRefusal(
      {
        ...observation,
        personEnrich: { ...observation.personEnrich!, status: "disabled" },
      },
      3_090,
    ),
    "endpoint_not_entitled",
  );
  assert.equal(
    a5PersonEnrichCanaryAccountRefusal(null, 0),
    "account_unavailable",
  );
});

test("execution refuses a changed packet before loading a credential", async () => {
  const harness = dependencies();
  let loaded = false;
  const report = await executeA5PersonEnrichCanary(
    {
      caseId: "person_enrich_profile",
      authorizedRequestChecksum: "0".repeat(64),
      sourceChecksum: "b".repeat(64),
    },
    {
      ...harness.value,
      loadApiKey: async () => {
        loaded = true;
        return "synthetic-key";
      },
    },
  );
  assert.equal(report.outcome, "authorization_mismatch");
  assert.equal(loaded, false);
  assert.deepEqual(harness.http.calls, []);
});

test("a retained journal attempt is never repeated", async () => {
  const harness = dependencies();
  const plan = a5PersonEnrichCanaryPlan("person_enrich_profile");
  const command = {
    caseId: "person_enrich_profile" as const,
    authorizedRequestChecksum: plan.requestChecksum,
    sourceChecksum: "b".repeat(64),
  };
  await executeA5PersonEnrichCanary(command, harness.value);
  const calls = harness.http.calls.length;
  const second = await executeA5PersonEnrichCanary(command, harness.value);
  assert.equal(second.outcome, "attempt_already_retained");
  assert.equal(harness.http.calls.length, calls);
});

test("refuses paid calls while the balance is within the reserve", async () => {
  const harness = dependencies({ creditsRemaining: 201 });
  const plan = a5PersonEnrichCanaryPlan("person_enrich_profile");
  const report = await executeA5PersonEnrichCanary(
    {
      caseId: "person_enrich_profile",
      authorizedRequestChecksum: plan.requestChecksum,
      sourceChecksum: "b".repeat(64),
    },
    harness.value,
  );
  assert.equal(report.outcome, "refused_before_paid_call");
  assert.equal(
    harness.http.calls.some((url) => url.endsWith("/person/search")),
    false,
  );
});

test("reports a normalized profile-enrich snapshot without private values", async () => {
  const harness = dependencies();
  const plan = a5PersonEnrichCanaryPlan("person_enrich_profile");
  const report = await executeA5PersonEnrichCanary(
    {
      caseId: "person_enrich_profile",
      authorizedRequestChecksum: plan.requestChecksum,
      sourceChecksum: "b".repeat(64),
    },
    harness.value,
  );
  assert.equal(report.outcome, "operator_quality_review_required");
  assert.ok("profiles" in report);
  const [profile] = report.profiles as Array<Record<string, unknown>>;
  assert.equal(profile?.normalizerOk, true);
  assert.equal(profile?.evidenceScope, "profile_enrich");
  assert.equal(profile?.providerPersonIdMatchesSeed, true);
  assert.equal(profile?.profileUrlMatchesRequest, true);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(
    serialized,
    /PRIVATE_NAME_SENTINEL|PRIVATE_REQUEST_SENTINEL|private-profile-sentinel/u,
  );
});
