/** Executed only by the adjacent test in an isolated server-only Node child. */
import assert from "node:assert/strict";
import {
  runCrustDataProbe,
  type CrustProbeDependencies,
  type CrustProbeRequest,
} from "./crustdata-probe-core.ts";

const profileUrl = "https://linkedin.com/in/private-profile-canary";
const address = "private-person-canary@example.invalid";
const key = "synthetic-private-key-canary";
const requestId = "private-request-id-canary";
const rawStatus = "private-status-canary";
const permission = (status = "enabled", rpm = 15) => ({
  api_version: "2025-11-01",
  token_limit_rpm: null,
  endpoints: [
    {
      path: "/person/contact/enrich",
      status,
      effective_rate_limit_rpm: rpm,
      fields: {
        enabled: [
          "contact.personal_emails.email",
          "contact.personal_emails.status",
        ],
        disabled: [],
      },
    },
  ],
});
const body = (statuses: readonly unknown[] = ["deliverable"]) => [
  {
    matched_on: profileUrl,
    match_type: "professional_network_profile_url",
    matches: [
      {
        confidence_score: 1,
        person_data: {
          name: "private-name-canary",
          contact: {
            personal_emails: statuses.map((status) => ({
              email: address,
              status,
            })),
            business_emails: [address],
          },
          [address]: "private-unknown-value-canary",
        },
      },
    ],
  },
];
const wire = (
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(value), { status, headers });

function harness(
  replies: (Response | Error)[],
  overrides: Partial<CrustProbeDependencies> = {},
) {
  const calls: {
    url: string;
    method: string | undefined;
    body: string | null;
  }[] = [];
  const fixtures: unknown[] = [];
  const confirmedPhases: string[] = [];
  let confirmations = 0;
  const dependencies: CrustProbeDependencies = {
    fetchApi: async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : null,
      });
      const reply = replies.shift();
      if (!reply) throw new Error("Unexpected duplicate call");
      if (reply instanceof Error) throw reply;
      return reply;
    },
    loadConfig: () => ({ apiKey: key }),
    paidBound: {
      kind: "reviewed_request_bound",
      maximumMatchedPeople: 1,
      creditsPerMatchedPerson: 2,
      evidenceReference: "synthetic-proof-only",
    },
    companyHistoryBound: {
      kind: "reviewed_request_bound",
      maximumCompanies: 1,
      creditsPerCompany: 2,
      evidenceReference: "synthetic-proof-only",
    },
    interactive: true,
    confirmPaid: async (phase) => {
      confirmations += 1;
      confirmedPhases.push(phase);
      return true;
    },
    now: () => 0,
    evidenceSource: "synthetic",
    writeFixture: async (_name, fixture) => {
      fixtures.push(fixture);
    },
    ...overrides,
  };
  return {
    dependencies,
    calls,
    fixtures,
    confirmedPhases,
    confirmations: () => confirmations,
  };
}
const companyName = "Private Company Canary";
const companyDomain = "private-domain-canary.example";
const industryNames = ["Private Industry Canary", "Private Sector Canary"];
const companyId = 900101;
const companyRequest: CrustProbeRequest = {
  phase: "company_history",
  companyName,
};
const jsonWire = (
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const companyPermission = (identify = "enabled", enrich = "enabled") => ({
  api_version: "2025-11-01",
  token_limit_rpm: null,
  endpoints: [
    {
      path: "/company/identify",
      status: identify,
      effective_rate_limit_rpm: 30,
    },
    { path: "/company/enrich", status: enrich, effective_rate_limit_rpm: 15 },
  ],
});
const matchDomain = "match-domain-canary.example";
const otherDomains = ["other-one-canary.example", "other-two-canary.example"];
const candidate = (
  id: number,
  confidence: number,
  domain: string | null = companyDomain,
) => ({
  confidence_score: confidence,
  company_data: {
    crustdata_company_id: id,
    basic_info: {
      crustdata_company_id: id,
      name: `${companyName} ${id}`,
      primary_domain: domain,
      industries: industryNames,
    },
  },
});
const identifyBody = (...matches: ReturnType<typeof candidate>[]) => [
  { matched_on: companyName, match_type: "name", matches },
];
const freeIdentify = (...matches: ReturnType<typeof candidate>[]) =>
  jsonWire(identifyBody(...matches), 200, { "x-credits-used": "0" });
const historyDates = ["2020-01-06", "2020-01-13", "2020-01-27", "2025-01-06"];
// The documented shape: matched_on is a string, and with fields ["headcount"]
// company_data holds the id and headcount but no basic_info.
const enrichBody = (
  dates: readonly string[] = historyDates,
  id = companyId,
  matchedOn: unknown = String(id),
) => [
  {
    matched_on: matchedOn,
    match_type: "crustdata_company_id",
    matches: [
      {
        confidence_score: 1,
        company_data: {
          crustdata_company_id: id,
          headcount: {
            source: companyName,
            timeseries: dates.map((date, index) => ({
              date,
              employee_count: 10 + index,
            })),
          },
        },
      },
    ],
  },
];
const paidEnrich = (
  credits = "2",
  dates?: readonly string[],
  id?: number,
  matchedOn?: unknown,
) =>
  jsonWire(enrichBody(dates, id, matchedOn), 200, {
    "x-credits-used": credits,
    "x-request-id": requestId,
  });
const byteLength = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;
function assertNoCompanyLeak(result: unknown) {
  const text = JSON.stringify(result);
  for (const secret of [
    companyName,
    companyDomain,
    matchDomain,
    ...otherDomains,
    "nomatch-canary",
    key,
    requestId,
    ...industryNames,
    "Private Key Canary",
  ])
    assert.equal(text.includes(secret), false);
}

const request: CrustProbeRequest = {
  phase: "contact",
  profileUrl,
  fixtureName: "synthetic-proof.json",
};

async function runSyntheticCases() {
  // Actual CLI import must remain inert even when a transport would be available.
  globalThis.fetch = async () => {
    throw new Error("Unexpected global network request");
  };
  await import("./crustdata-probe.ts");
  {
    const h = harness([
      wire(permission()),
      wire({ account: { credits: 12.5 } }),
    ]);
    const result = await runCrustDataProbe(
      { phase: "discovery" },
      h.dependencies,
    );
    assert.equal(result.report.code, "discovery_complete");
    assert.equal(result.report.evidenceSource, "synthetic");
    assert.deepEqual(
      h.calls.map((call) => call.method),
      ["GET", "GET"],
    );
    assert.equal(h.confirmations(), 0);
  }
  for (const override of [
    { interactive: false },
    { confirmPaid: async () => false },
    { paidBound: { kind: "unavailable" as const } },
    {
      paidBound: {
        kind: "reviewed_request_bound" as const,
        maximumMatchedPeople: 1 as const,
        creditsPerMatchedPerson: 3,
        evidenceReference: "synthetic",
      },
    },
  ]) {
    const h = harness([], override);
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).exitCode,
      2,
    );
    assert.equal(h.calls.length, 0);
  }
  {
    const h = harness([wire(permission("disabled"))]);
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).report.code,
      "provider_not_entitled",
    );
    assert.equal(h.calls.length, 1);
  }
  for (const [credits, rpm, code] of [
    [null, 15, "credit_balance_unknown"],
    [1, 15, "credit_balance_insufficient"],
    [10, 0, "rate_capacity_unavailable"],
  ] as const) {
    const h = harness([
      wire(permission("enabled", rpm)),
      wire({ account: { credits } }),
    ]);
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).report.code,
      code,
    );
    assert.equal(h.calls.length, 2);
  }
  {
    const h = harness([
      wire(permission()),
      wire({ account: { credits: 12 } }),
      wire(body(), 200, { "x-credits-used": "2", "x-request-id": requestId }),
    ]);
    const result = await runCrustDataProbe(request, h.dependencies);
    assert.equal(result.report.code, "contact_observed_no_repeat");
    assert.equal(result.report.fixtureWritten, true);
    assert.equal(h.confirmations(), 1);
    assert.equal(h.calls.length, 3);
    assert.deepEqual(
      h.calls.map((call) => call.url),
      [
        "https://api.crustdata.com/account/endpoints?path=/person/contact/enrich",
        "https://api.crustdata.com/account/credits",
        "https://api.crustdata.com/person/contact/enrich",
      ],
    );
    assert.deepEqual(JSON.parse(h.calls[2]?.body ?? "null"), {
      professional_network_profile_urls: [profileUrl],
      fields: ["contact.personal_emails"],
    });
    const report = JSON.stringify(result.report);
    const fixture = JSON.stringify(h.fixtures);
    for (const secret of [
      profileUrl,
      address,
      key,
      requestId,
      "private-name-canary",
      "private-unknown-value-canary",
    ]) {
      assert.equal(report.includes(secret), false);
      assert.equal(fixture.includes(secret), false);
    }
    assert.equal(report.includes("probe-0-0@example.test"), false);
    assert.equal(fixture.includes("probe-0-0@example.test"), true);
  }
  {
    const h = harness([
      wire(permission()),
      wire({ account: { credits: 12 } }),
      wire(body([rawStatus]), 200, {
        "x-credits-used": "2",
        "x-request-id": address,
      }),
    ]);
    const result = await runCrustDataProbe(request, h.dependencies);
    assert.equal(result.report.code, "contact_observed_with_gaps_no_repeat");
    assert.equal(result.report.contact?.shape?.unrecognizedStatusCount, 1);
    assert.deepEqual(result.report.contact?.shape?.knownStatusValues, []);
    assert.equal(JSON.stringify(result).includes(rawStatus), false);
    assert.equal(JSON.stringify(h.fixtures).includes(rawStatus), false);
    assert.equal(
      JSON.stringify(h.fixtures).includes("probe_redacted_unrecognized"),
      true,
    );
  }
  for (const [reply, code] of [
    [new Error("private transport canary"), "possible_spend_no_repeat"],
    [wire({}, 403), "provider_not_entitled"],
    [
      wire(body(), 200, { "x-credits-used": "4" }),
      "paid_bound_violated_no_repeat",
    ],
    [wire(body()), "contact_observed_with_gaps_no_repeat"],
  ] as const) {
    const h = harness([
      wire(permission()),
      wire({ account: { credits: 12 } }),
      reply,
    ]);
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).report.code,
      code,
    );
    assert.equal(h.calls.length, 3);
  }
  {
    const h = harness(
      [
        wire(permission()),
        wire({ account: { credits: 12 } }),
        wire(body(), 200, { "x-credits-used": "2" }),
      ],
      {
        writeFixture: async () => {
          throw new Error("private filesystem canary");
        },
      },
    );
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).report.code,
      "fixture_write_failed_no_repeat",
    );
    assert.equal(h.calls.length, 3);
  }
  {
    const mutable = { ...request };
    const proof = {
      kind: "reviewed_request_bound" as const,
      maximumMatchedPeople: 1 as const,
      creditsPerMatchedPerson: 2,
      evidenceReference: "synthetic",
    };
    const h = harness(
      [
        wire(permission()),
        wire({ account: { credits: 12 } }),
        wire(body(), 200, { "x-credits-used": "2" }),
      ],
      {
        paidBound: proof,
        confirmPaid: async () => {
          mutable.profileUrl = "https://linkedin.com/in/changed-canary";
          proof.creditsPerMatchedPerson = 99;
          return true;
        },
      },
    );
    assert.equal(
      (await runCrustDataProbe(mutable, h.dependencies)).report.code,
      "contact_observed_no_repeat",
    );
    assert.equal(h.calls[2]?.body?.includes(profileUrl), true);
  }

  {
    const plural = body();
    const first = plural[0]?.matches[0];
    if (!first) throw new Error("Missing synthetic match");
    plural[0]?.matches.push(first);
    const h = harness([
      wire(permission()),
      wire({ account: { credits: 12 } }),
      wire(plural, 200, { "x-credits-used": "2" }),
    ]);
    assert.equal(
      (await runCrustDataProbe(request, h.dependencies)).report.code,
      "paid_bound_violated_no_repeat",
    );
    assert.equal(h.calls.length, 3);
    assert.equal(h.fixtures.length, 0);
  }

  // Company history: dry run makes no request, loads no key and prompts nobody.
  {
    const h = harness([], {
      loadConfig: () => {
        throw new Error("Unexpected configuration read");
      },
    });
    const result = await runCrustDataProbe(
      { ...companyRequest, dryRun: true },
      h.dependencies,
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.report.code, "company_history_preview_no_requests");
    assert.equal(result.report.evidenceSource, "no_provider_observation");
    assert.equal(result.report.paidBoundStatus, "reviewed_request_bound");
    assert.deepEqual(result.report.companyHistory, {
      domainGiven: false,
      endpointAccess: null,
      identify: null,
      enrich: null,
    });
    assert.equal(h.calls.length, 0);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // Company history: a non-interactive run, an unproved bound, an invalid name
  // and a missing key all stop before any request.
  for (const [override, input, code] of [
    [{ interactive: false }, companyRequest, "paid_authorization_absent"],
    [
      { companyHistoryBound: { kind: "unavailable" as const } },
      companyRequest,
      "paid_bound_unproved",
    ],
    [
      {
        companyHistoryBound: {
          kind: "reviewed_request_bound" as const,
          maximumCompanies: 1 as const,
          creditsPerCompany: 3,
          evidenceReference: "synthetic",
        },
      },
      companyRequest,
      "paid_bound_unproved",
    ],
    [{}, { phase: "company_history" as const }, "invalid_request"],
    [{ loadConfig: () => ({}) }, companyRequest, "provider_not_configured"],
    [
      {
        loadConfig: () => {
          throw new Error("private configuration canary");
        },
      },
      companyRequest,
      "configuration_invalid",
    ],
  ] as const) {
    const h = harness([], override);
    const result = await runCrustDataProbe(input, h.dependencies);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, code);
    assert.equal(h.calls.length, 0);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // Company history: the whole sequence, with the exact requests and report.
  {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(candidate(companyId, 1)),
      paidEnrich("2"),
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 0);
    assert.equal(result.report.code, "company_history_observed_no_repeat");
    assert.equal(result.report.evidenceSource, "synthetic");
    assert.equal(result.report.fixtureWritten, false);
    assert.equal(result.report.paidRepeatAuthorized, false);
    assert.deepEqual(h.confirmedPhases, ["company_history"]);
    assert.deepEqual(
      h.calls.map((call) => [call.method, call.url]),
      [
        ["GET", "https://api.crustdata.com/account/endpoints"],
        ["POST", "https://api.crustdata.com/company/identify"],
        ["POST", "https://api.crustdata.com/company/enrich"],
      ],
    );
    assert.equal(h.calls[0]?.body, null);
    assert.deepEqual(JSON.parse(h.calls[1]?.body ?? "null"), {
      fields: null,
      names: [companyName],
    });
    assert.deepEqual(JSON.parse(h.calls[2]?.body ?? "null"), {
      crustdata_company_ids: [companyId],
      fields: ["headcount"],
    });
    assert.deepEqual(result.report.companyHistory, {
      domainGiven: false,
      endpointAccess: {
        httpStatus: 200,
        identify: "granted",
        enrich: "granted",
      },
      identify: {
        httpStatus: 200,
        creditsUsedMilli: 0,
        topConfidence: 1,
        candidatesAtOrAboveFloor: 1,
        candidatesWithMatchingDomain: null,
        industriesPresent: true,
        industryCount: 2,
      },
      enrich: {
        httpStatus: 200,
        creditsUsedMilli: 2000,
        envelopeAccepted: true,
        diagnostics: {
          contentTypeJson: true,
          responseBytes: byteLength(enrichBody()),
          byteLimitExceeded: false,
          topLevelKind: "array",
          entryCount: 1,
          matchedOnKind: "string",
          matchCount: 1,
          companyDataKeys: ["crustdata_company_id", "headcount"],
          timeseriesPresent: true,
        },
        pointCount: 4,
        firstObservedOn: "2020-01-06",
        lastObservedOn: "2025-01-06",
        spanYears: 5,
        medianSpacingDays: 14,
      },
    });
    assertNoCompanyLeak(result);
    assert.equal(h.fixtures.length, 0);
  }
  // Company history: an account without both company endpoints stops free.
  for (const [permissionBody, access] of [
    [companyPermission("enabled", "disabled"), ["granted", "denied"]],
    [companyPermission("disabled", "enabled"), ["denied", "granted"]],
    [
      {
        ...companyPermission(),
        endpoints: companyPermission().endpoints.slice(0, 1),
      },
      ["granted", "unknown"],
    ],
  ] as const) {
    const h = harness([jsonWire(permissionBody)]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "endpoint_not_granted");
    assert.deepEqual(result.report.companyHistory, {
      domainGiven: false,
      endpointAccess: {
        httpStatus: 200,
        identify: access[0],
        enrich: access[1],
      },
      identify: null,
      enrich: null,
    });
    assert.equal(h.calls.length, 1);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // Company history: an unresolved company makes no paid call and no prompt.
  for (const [matches, top, atFloor] of [
    [[], null, 0],
    [[candidate(companyId, 0.6)], 0.6, 0],
    [[candidate(companyId, 0.95), candidate(900202, 0.9)], 0.95, 2],
  ] as const) {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(...matches),
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "unresolved_no_paid_call");
    assert.equal(result.report.companyHistory?.identify?.topConfidence, top);
    assert.equal(
      result.report.companyHistory?.identify?.candidatesAtOrAboveFloor,
      atFloor,
    );
    assert.equal(result.report.companyHistory?.enrich, null);
    assert.equal(h.calls.length, 2);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // Company history: identify reporting any credits stops before the paid call.
  {
    const h = harness([
      jsonWire(companyPermission()),
      jsonWire(identifyBody(candidate(companyId, 1)), 200, {
        "x-credits-used": "1",
        "x-request-id": requestId,
      }),
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 3);
    assert.equal(result.report.code, "identify_credits_reported_no_paid_call");
    assert.equal(
      result.report.companyHistory?.identify?.creditsUsedMilli,
      1000,
    );
    assert.equal(h.calls.length, 2);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // Company history: a name the identify request refuses is never sent.
  {
    const h = harness([jsonWire(companyPermission())]);
    const result = await runCrustDataProbe(
      { phase: "company_history", companyName: "Private|Canary" },
      h.dependencies,
    );
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "provider_invalid_request");
    assert.equal(h.calls.length, 1);
    assert.equal(h.confirmations(), 0);
  }
  // Company history: an identify failure stops free; declining stops before enrich.
  {
    const h = harness([
      jsonWire(companyPermission()),
      jsonWire({}, 429, { "x-credits-used": "0" }),
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "provider_rate_limited");
    assert.equal(result.report.companyHistory?.identify?.httpStatus, 429);
    assert.equal(h.confirmations(), 0);
  }
  {
    const h = harness(
      [jsonWire(companyPermission()), freeIdentify(candidate(companyId, 1))],
      { confirmPaid: async () => false },
    );
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "paid_authorization_absent");
    assert.equal(h.calls.length, 2);
    assert.equal(result.report.companyHistory?.enrich, null);
  }
  // Company history: credits above two exit 3, two exactly does not; a timeout
  // and an unreadable 2xx exit 3 and say not to repeat; other answers exit 2.
  for (const [reply, exitCode, code, enrich] of [
    [
      paidEnrich("2.001"),
      3,
      "paid_bound_violated_no_repeat",
      { httpStatus: 200, creditsUsedMilli: 2001, envelopeAccepted: true },
    ],
    [
      jsonWire({ error: "private body canary" }, 500, {
        "x-credits-used": "4",
      }),
      3,
      "paid_bound_violated_no_repeat",
      { httpStatus: 500, creditsUsedMilli: 4000, envelopeAccepted: false },
    ],
    [
      Object.assign(new Error("private transport canary"), {
        name: "TimeoutError",
      }),
      3,
      "possible_spend_no_repeat",
      { httpStatus: null, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 200, { "x-credits-used": "2" }),
      3,
      "possible_spend_no_repeat",
      { httpStatus: 200, creditsUsedMilli: 2000, envelopeAccepted: false },
    ],
    [
      jsonWire([], 200, { "x-credits-used": "2" }),
      3,
      "possible_spend_no_repeat",
      { httpStatus: 200, creditsUsedMilli: 2000, envelopeAccepted: false },
    ],
    [
      new Response("not json", {
        status: 200,
        headers: { "x-credits-used": "2" },
      }),
      3,
      "possible_spend_no_repeat",
      { httpStatus: 200, creditsUsedMilli: 2000, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 404),
      2,
      "provider_endpoint_unavailable",
      { httpStatus: 404, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 410),
      2,
      "provider_endpoint_unavailable",
      { httpStatus: 410, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 403),
      2,
      "provider_not_entitled",
      { httpStatus: 403, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 401),
      2,
      "provider_authentication_failed",
      { httpStatus: 401, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire({}, 503),
      2,
      "provider_unavailable",
      { httpStatus: 503, creditsUsedMilli: null, envelopeAccepted: false },
    ],
    [
      jsonWire(enrichBody(), 200),
      2,
      "company_history_observed_with_gaps_no_repeat",
      { httpStatus: 200, creditsUsedMilli: null, envelopeAccepted: true },
    ],
    [
      paidEnrich("2", []),
      2,
      "company_history_observed_with_gaps_no_repeat",
      { httpStatus: 200, creditsUsedMilli: 2000, envelopeAccepted: true },
    ],
  ] as const) {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(candidate(companyId, 1)),
      reply,
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.exitCode, exitCode);
    assert.equal(result.report.code, code);
    assert.equal(h.calls.length, 3);
    assert.equal(h.confirmations(), 1);
    assert.equal(
      result.report.companyHistory?.enrich?.httpStatus,
      enrich.httpStatus,
    );
    assert.equal(
      result.report.companyHistory?.enrich?.creditsUsedMilli,
      enrich.creditsUsedMilli,
    );
    assert.equal(
      result.report.companyHistory?.enrich?.envelopeAccepted,
      enrich.envelopeAccepted,
    );
    assert.equal(result.report.paidRepeatAuthorized, false);
    assertNoCompanyLeak(result);
  }
  // Company history with --domain: one of several candidates at the floor
  // carries the domain, so it resolves and prompts; the id sent is that one's.
  {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(
        candidate(companyId, 1, otherDomains[0]),
        candidate(900202, 0.95, otherDomains[1]),
        candidate(
          900303,
          0.9,
          `https://www.${matchDomain.toUpperCase()}/about`,
        ),
        candidate(900404, 0.85, null),
        candidate(900505, 0.6, matchDomain),
      ),
      paidEnrich("2", undefined, 900303),
    ]);
    const result = await runCrustDataProbe(
      { ...companyRequest, domain: matchDomain },
      h.dependencies,
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.report.code, "company_history_observed_no_repeat");
    assert.deepEqual(JSON.parse(h.calls[2]?.body ?? "null"), {
      crustdata_company_ids: [900303],
      fields: ["headcount"],
    });
    assert.deepEqual(h.confirmedPhases, ["company_history"]);
    assert.equal(result.report.companyHistory?.domainGiven, true);
    assert.deepEqual(result.report.companyHistory?.identify, {
      httpStatus: 200,
      creditsUsedMilli: 0,
      topConfidence: 1,
      candidatesAtOrAboveFloor: 4,
      candidatesWithMatchingDomain: 1,
      industriesPresent: true,
      industryCount: 2,
    });
    assertNoCompanyLeak(result);
  }
  // With --domain, zero or two matches and a single candidate whose domain
  // differs all stop before the prompt.
  for (const [matches, atFloor, matching] of [
    [
      [
        candidate(companyId, 1, otherDomains[0]),
        candidate(900202, 0.95, otherDomains[1]),
        candidate(900303, 0.9, null),
      ],
      3,
      0,
    ],
    [
      [
        candidate(companyId, 1, matchDomain),
        candidate(900202, 0.95, `http://${matchDomain}`),
        candidate(900303, 0.9, otherDomains[1]),
      ],
      3,
      2,
    ],
    [[candidate(companyId, 1, otherDomains[0])], 1, 0],
  ] as const) {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(...matches),
    ]);
    const result = await runCrustDataProbe(
      { ...companyRequest, domain: matchDomain },
      h.dependencies,
    );
    assert.equal(result.exitCode, 2);
    assert.equal(result.report.code, "unresolved_no_paid_call");
    assert.equal(result.report.companyHistory?.domainGiven, true);
    assert.equal(
      result.report.companyHistory?.identify?.candidatesAtOrAboveFloor,
      atFloor,
    );
    assert.equal(
      result.report.companyHistory?.identify?.candidatesWithMatchingDomain,
      matching,
    );
    assert.equal(result.report.companyHistory?.enrich, null);
    assert.equal(h.calls.length, 2);
    assert.equal(h.confirmations(), 0);
    assertNoCompanyLeak(result);
  }
  // A malformed domain answers invalid_request before any request, even on a
  // preview.
  for (const domain of ["", "not a domain", "localhost", "192.168.0.1"]) {
    for (const dryRun of [false, true]) {
      const h = harness([]);
      const result = await runCrustDataProbe(
        { ...companyRequest, domain, ...(dryRun && { dryRun }) },
        h.dependencies,
      );
      assert.equal(result.exitCode, 2);
      assert.equal(result.report.code, "invalid_request");
      assert.equal(result.report.companyHistory?.domainGiven, true);
      assert.equal(h.calls.length, 0);
      assert.equal(h.confirmations(), 0);
      assertNoCompanyLeak(result);
    }
  }
  // A well-formed domain on a preview makes no request and reports it only as given.
  {
    const h = harness([]);
    const result = await runCrustDataProbe(
      { ...companyRequest, domain: matchDomain, dryRun: true },
      h.dependencies,
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.report.code, "company_history_preview_no_requests");
    assert.equal(result.report.companyHistory?.domainGiven, true);
    assert.equal(h.calls.length, 0);
    assertNoCompanyLeak(result);
  }
  // Company history diagnostics: every 2xx path reports what the answer looked
  // like, as counts, kinds and field names only.
  {
    const diagnosed = (
      contentTypeJson: boolean,
      responseBytes: number | null,
      shape: Record<string, unknown> = {},
    ) => ({
      contentTypeJson,
      responseBytes,
      byteLimitExceeded: false,
      topLevelKind: "unreadable",
      entryCount: null,
      matchedOnKind: null,
      matchCount: null,
      companyDataKeys: [],
      timeseriesPresent: false,
      ...shape,
    });
    const rejectedEntry = (matchedOn?: unknown) => ({
      ...(matchedOn === undefined ? {} : { matched_on: matchedOn }),
      matches: [{ company_data: { crustdata_company_id: companyId } }],
    });
    const gapBody = [
      {
        matched_on: "900101",
        matches: [
          {
            company_data: {
              crustdata_company_id: companyId,
              "Private Key Canary": 1,
              ["k".repeat(65)]: 1,
              headcount: { total: 1 },
            },
          },
        ],
      },
    ];
    const overrunChunk = new Uint8Array(1024 * 1024);
    const overrun = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 4; index += 1)
          controller.enqueue(overrunChunk);
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    for (const [reply, code, diagnostics] of [
      [
        paidEnrich("2", undefined, undefined, 900101),
        "company_history_observed_no_repeat",
        diagnosed(true, byteLength(enrichBody(undefined, companyId, 900101)), {
          topLevelKind: "array",
          entryCount: 1,
          matchedOnKind: "number",
          matchCount: 1,
          companyDataKeys: ["crustdata_company_id", "headcount"],
          timeseriesPresent: true,
        }),
      ],
      [
        jsonWire({}, 200, { "x-credits-used": "2" }),
        "possible_spend_no_repeat",
        diagnosed(true, 2, { topLevelKind: "object" }),
      ],
      [
        jsonWire("text", 200, { "x-credits-used": "2" }),
        "possible_spend_no_repeat",
        diagnosed(true, 6, { topLevelKind: "other" }),
      ],
      [
        jsonWire([], 200, { "x-credits-used": "2" }),
        "possible_spend_no_repeat",
        diagnosed(true, 2, { topLevelKind: "array", entryCount: 0 }),
      ],
      [
        jsonWire([rejectedEntry("900999")], 200, { "x-credits-used": "2" }),
        "possible_spend_no_repeat",
        diagnosed(true, byteLength([rejectedEntry("900999")]), {
          topLevelKind: "array",
          entryCount: 1,
          matchedOnKind: "string",
          matchCount: 1,
          companyDataKeys: ["crustdata_company_id"],
        }),
      ],
      [
        jsonWire([rejectedEntry({ nested: 1 })], 200, {
          "x-credits-used": "2",
        }),
        "possible_spend_no_repeat",
        diagnosed(true, byteLength([rejectedEntry({ nested: 1 })]), {
          topLevelKind: "array",
          entryCount: 1,
          matchedOnKind: "other",
          matchCount: 1,
          companyDataKeys: ["crustdata_company_id"],
        }),
      ],
      [
        jsonWire([rejectedEntry(), rejectedEntry("900101")], 200, {
          "x-credits-used": "2",
        }),
        "possible_spend_no_repeat",
        diagnosed(
          true,
          byteLength([rejectedEntry(), rejectedEntry("900101")]),
          {
            topLevelKind: "array",
            entryCount: 2,
            matchedOnKind: "absent",
            matchCount: 1,
            companyDataKeys: ["crustdata_company_id"],
          },
        ),
      ],
      [
        jsonWire(gapBody, 200, { "x-credits-used": "2" }),
        "company_history_observed_with_gaps_no_repeat",
        diagnosed(true, byteLength(gapBody), {
          topLevelKind: "array",
          entryCount: 1,
          matchedOnKind: "string",
          matchCount: 1,
          companyDataKeys: ["crustdata_company_id", "headcount"],
          timeseriesPresent: false,
        }),
      ],
      [
        new Response("not json", {
          status: 200,
          headers: { "x-credits-used": "2" },
        }),
        "possible_spend_no_repeat",
        diagnosed(false, null),
      ],
      [
        new Response("{", {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-credits-used": "2",
          },
        }),
        "possible_spend_no_repeat",
        diagnosed(true, 1),
      ],
      [
        new Response(overrun, {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-credits-used": "2",
          },
        }),
        "possible_spend_no_repeat",
        diagnosed(true, 4 * 1024 * 1024 + 1, { byteLimitExceeded: true }),
      ],
    ] as const) {
      const h = harness([
        jsonWire(companyPermission()),
        freeIdentify(candidate(companyId, 1)),
        reply,
      ]);
      const result = await runCrustDataProbe(companyRequest, h.dependencies);
      assert.equal(result.report.code, code);
      const observed = result.report.companyHistory?.enrich?.diagnostics;
      // The accepted-with-gaps case has no credit header, so its size is the
      // body's own: compare everything but that one number there.
      assert.deepEqual(
        diagnostics.responseBytes === null && observed?.contentTypeJson === true
          ? { ...observed, responseBytes: null }
          : observed,
        diagnostics,
      );
      assert.equal(typeof observed?.contentTypeJson, "boolean");
      assertNoCompanyLeak(result);
    }
  }
  // Diagnostics stay null when no 2xx answer was read.
  for (const reply of [
    jsonWire({}, 404),
    jsonWire({}, 503),
    Object.assign(new Error("private transport canary"), {
      name: "TimeoutError",
    }),
  ]) {
    const h = harness([
      jsonWire(companyPermission()),
      freeIdentify(candidate(companyId, 1)),
      reply,
    ]);
    const result = await runCrustDataProbe(companyRequest, h.dependencies);
    assert.equal(result.report.companyHistory?.enrich?.diagnostics, null);
  }
}
void runSyntheticCases();
