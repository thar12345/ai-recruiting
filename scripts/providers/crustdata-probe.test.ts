import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  checkedCrustProbePaidBound,
  parseCrustProbeArguments,
  runCrustDataProbe,
} from "./crustdata-probe-core.ts";

const forbidden = () => {
  throw new Error("Unexpected external effect");
};
const deps = {
  fetchApi: forbidden,
  loadConfig: forbidden,
  paidBound: checkedCrustProbePaidBound,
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
