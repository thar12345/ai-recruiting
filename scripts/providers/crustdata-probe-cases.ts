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
    interactive: true,
    confirmPaid: async () => {
      confirmations += 1;
      return true;
    },
    now: () => 0,
    evidenceSource: "synthetic",
    writeFixture: async (_name, fixture) => {
      fixtures.push(fixture);
    },
    ...overrides,
  };
  return { dependencies, calls, fixtures, confirmations: () => confirmations };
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
}
void runSyntheticCases();
