import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  checkedCrustCompanyHistoryProbeBound,
  checkedCrustProbePaidBound,
  parseCrustProbeArguments,
  runCrustDataProbe,
  summarizeHeadcountHistory,
} from "./crustdata-probe-core.ts";

const forbidden = () => {
  throw new Error("Unexpected external effect");
};
const deps = {
  fetchApi: forbidden,
  loadConfig: forbidden,
  paidBound: checkedCrustProbePaidBound,
  companyHistoryBound: { kind: "unavailable" as const },
  interactive: true,
  confirmPaid: async () => {
    throw new Error("Unexpected confirmation");
  },
  now: () => 0,
  evidenceSource: "synthetic" as const,
};

test("preview and unavailable paid proof do not load a key, prompt, write or request", async () => {
  assert.equal(
    (await runCrustDataProbe({ phase: "preview" }, deps)).report.code,
    "preview_no_requests",
  );
  assert.equal(
    (
      await runCrustDataProbe(
        { phase: "contact", profileUrl: "https://linkedin.com/in/synthetic" },
        deps,
      )
    ).report.code,
    "paid_bound_unproved",
  );
});

test("the company history bound is the reviewed two-credit single-company bound", () => {
  assert.deepEqual(checkedCrustCompanyHistoryProbeBound, {
    kind: "reviewed_request_bound",
    maximumCompanies: 1,
    creditsPerCompany: 2,
    evidenceReference: "pro-302-step-0-2026-09-26",
  });
  assert.deepEqual(checkedCrustProbePaidBound, { kind: "unavailable" });
});

test("company history preview and unproved bound do not load a key, prompt or request", async () => {
  const request = {
    phase: "company_history" as const,
    companyName: "Synthetic",
  };
  const preview = await runCrustDataProbe({ ...request, dryRun: true }, deps);
  assert.equal(preview.exitCode, 0);
  assert.equal(preview.report.code, "company_history_preview_no_requests");
  const unproved = await runCrustDataProbe(request, deps);
  assert.equal(unproved.exitCode, 2);
  assert.equal(unproved.report.code, "paid_bound_unproved");
});

test("headcount history summary is exact for span and median spacing", () => {
  assert.deepEqual(summarizeHeadcountHistory([]), {
    pointCount: 0,
    firstObservedOn: null,
    lastObservedOn: null,
    spanYears: null,
    medianSpacingDays: null,
  });
  assert.deepEqual(summarizeHeadcountHistory([{ observedOn: "2020-01-06" }]), {
    pointCount: 1,
    firstObservedOn: "2020-01-06",
    lastObservedOn: "2020-01-06",
    spanYears: 0,
    medianSpacingDays: null,
  });
  assert.deepEqual(
    summarizeHeadcountHistory([
      { observedOn: "2020-01-06" },
      { observedOn: "2020-01-13" },
      { observedOn: "2020-01-27" },
    ]),
    {
      pointCount: 3,
      firstObservedOn: "2020-01-06",
      lastObservedOn: "2020-01-27",
      spanYears: 0.06,
      medianSpacingDays: 10.5,
    },
  );
  assert.deepEqual(
    summarizeHeadcountHistory([
      { observedOn: "2020-01-06" },
      { observedOn: "2020-01-13" },
      { observedOn: "2020-01-27" },
      { observedOn: "2025-01-06" },
    ]),
    {
      pointCount: 4,
      firstObservedOn: "2020-01-06",
      lastObservedOn: "2025-01-06",
      spanYears: 5,
      medianSpacingDays: 14,
    },
  );
});

test("missing Phase A configuration exits before importing a guarded provider", async () => {
  assert.equal(
    (
      await runCrustDataProbe(
        { phase: "discovery" },
        { ...deps, loadConfig: () => ({}) },
      )
    ).report.code,
    "provider_not_configured",
  );
});

test("operator argument schema rejects ambiguity, broad modes and path traversal", () => {
  assert.deepEqual(parseCrustProbeArguments([]), { phase: "preview" });
  assert.deepEqual(parseCrustProbeArguments(["--phase-a"]), {
    phase: "discovery",
  });
  for (const args of [
    ["--all"],
    ["--phase-a", "--phase-a"],
    ["--enrich"],
    ["--enrich", "https://example.test/profile"],
    ["--enrich", "https://linkedin.com/in/synthetic", "--max-credits", "2"],
    [
      "--enrich",
      "https://linkedin.com/in/synthetic",
      "--fixture-name",
      "../private.json",
    ],
  ])
    assert.equal(parseCrustProbeArguments(args), null);
  assert.deepEqual(parseCrustProbeArguments(["--company-history", "Acme"]), {
    phase: "company_history",
    companyName: "Acme",
  });
  for (const args of [
    ["--company-history", "Acme", "--dry-run"],
    ["--dry-run", "--company-history", "Acme"],
  ])
    assert.deepEqual(parseCrustProbeArguments(args), {
      phase: "company_history",
      companyName: "Acme",
      dryRun: true,
    });
  assert.deepEqual(
    parseCrustProbeArguments([
      "--company-history",
      "Acme",
      "--domain",
      "acme.example",
    ]),
    { phase: "company_history", companyName: "Acme", domain: "acme.example" },
  );
  for (const args of [
    ["--domain", "acme.example", "--company-history", "Acme", "--dry-run"],
    ["--company-history", "Acme", "--dry-run", "--domain", "acme.example"],
    ["--dry-run", "--company-history", "Acme", "--domain", "acme.example"],
  ])
    assert.deepEqual(parseCrustProbeArguments(args), {
      phase: "company_history",
      companyName: "Acme",
      domain: "acme.example",
      dryRun: true,
    });
  assert.deepEqual(
    parseCrustProbeArguments(["--company-history", "Acme", "--domain", ""]),
    { phase: "company_history", companyName: "Acme", domain: "" },
  );
  for (const args of [
    ["--company-history", "Acme", "--domain"],
    ["--company-history", "Acme", "--domain", "--dry-run"],
    ["--company-history", "Acme", "--domain", "--phase-a"],
    [
      "--company-history",
      "Acme",
      "--domain",
      "a.example",
      "--domain",
      "b.example",
    ],
    ["--company-history", "--domain", "acme.example"],
    ["--domain", "acme.example"],
    ["--phase-a", "--domain", "acme.example"],
    [
      "--enrich",
      "https://linkedin.com/in/synthetic",
      "--domain",
      "acme.example",
    ],
  ])
    assert.equal(parseCrustProbeArguments(args), null);
  for (const args of [
    ["--company-history"],
    ["--company-history", ""],
    ["--company-history", "   "],
    ["--company-history", "--dry-run"],
    ["--company-history", "--phase-a"],
    ["--company-history", "Acme", "Other"],
    ["--company-history", "Acme", "--dry-run", "--dry-run"],
    ["--company-history", "Acme", "--max-credits", "2"],
    ["--company-history", "x".repeat(201)],
    ["--phase-a", "--company-history", "Acme"],
  ])
    assert.equal(parseCrustProbeArguments(args), null);
  assert.deepEqual(
    parseCrustProbeArguments([
      "--enrich",
      "https://linkedin.com/in/synthetic",
      "--fixture-name",
      "synthetic-proof.json",
    ]),
    {
      phase: "contact",
      profileUrl: "https://linkedin.com/in/synthetic",
      fixtureName: "synthetic-proof.json",
    },
  );
});

test("strict injected-fetch proof scenarios run in the supported server-only Node runtime", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      fileURLToPath(new URL("./crustdata-probe-cases.ts", import.meta.url)),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(
    result.stdout,
    "",
    "Importing the actual CLI must not print or run it",
  );
});

for (const [args, expectedCode, expectedExit] of [
  [["--dry-run"], "preview_no_requests", 0],
  [["--enrich", "https://linkedin.com/in/synthetic"], "paid_bound_unproved", 2],
  [
    ["--company-history", "Synthetic Company", "--dry-run"],
    "company_history_preview_no_requests",
    0,
  ],
  [["--company-history", "Synthetic Company"], "paid_authorization_absent", 2],
] as const) {
  test(`manual entry point ${expectedCode} stays inert in an empty environment`, () => {
    const result = spawnSync(
      process.execPath,
      [
        "--conditions=react-server",
        "--import",
        "tsx",
        fileURLToPath(new URL("./crustdata-probe.ts", import.meta.url)),
        ...args,
      ],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        env: { NODE_OPTIONS: "" },
        encoding: "utf8",
        timeout: 10_000,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, expectedExit, result.stderr || result.stdout);
    assert.match(result.stdout, new RegExp(expectedCode));
    assert.equal(result.stdout.includes("APPROVE ONE PROBE"), false);
  });
}
