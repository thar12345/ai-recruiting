import assert from "node:assert/strict";
import test from "node:test";

import { textMentionsProtectedAttribute } from "../../packages/contracts/src/sourcing-checklist.js";
import { MAX_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import type { ActiveLocalSupabaseRuntime } from "../database/local-supabase-session.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { reviewedLocalPrompts } from "./ai-prompts.js";
import {
  evaluateReadiness,
  findWatchedEnvironment,
  judgementBatchRowCap,
  parseTrialArguments,
  previewTrial,
  projectTrialReport,
  promptBlockers,
  providerKeyPresence,
  reportTrial,
  runAutonomousSourcingTrialCli,
  seedTrial,
  trialCaps,
  trialCapsAreOrdered,
  trialClientCompanyName,
  trialFixtureItems,
  trialOwnerBudgetMicroUsd,
  trialRoleTitle,
  trialTargetCompanies,
  trialWorstCase,
  watchedEnvironmentNames,
  type EnvironmentTexts,
  type PreviewSnapshot,
  type PromptSnapshot,
  type RawReport,
  type SeedResult,
  type TrialDatabase,
  type TrialDependencies,
  type TrialReserves,
} from "./autonomous-sourcing-trial.js";

const sha = "0123456789abcdef0123456789abcdef01234567";
const cycleId = "00000000-0000-4000-8000-000000063801";
const reserves: TrialReserves = {
  exaLookupMicroUsd: 7_000,
  exaSearchMicroUsd: 7_000,
  judgeAttemptMicroUsd: 200_000,
  personaAttemptMicroUsd: 50_000,
};

test("preview is the default and only seed and report take arguments", () => {
  assert.deepEqual(parseTrialArguments([]), { command: "preview" });
  assert.deepEqual(parseTrialArguments(["--"]), { command: "preview" });
  assert.deepEqual(parseTrialArguments(["--", "preview"]), {
    command: "preview",
  });
  assert.equal(parseTrialArguments(["preview", "extra"]), null);
  assert.deepEqual(
    parseTrialArguments(["seed", "--confirm-reviewed-pro-638", sha]),
    { command: "seed", commit: sha },
  );
  assert.deepEqual(
    parseTrialArguments(["--", "seed", "--confirm-reviewed-pro-638", sha]),
    { command: "seed", commit: sha },
  );
  assert.deepEqual(parseTrialArguments(["report", cycleId]), {
    command: "report",
    cycleId,
  });
});

test("seed needs the PRO-638 confirmation and a full lowercase commit, and report a UUID", () => {
  for (const refused of [
    ["seed"],
    ["seed", sha],
    ["seed", "--confirm-reviewed-local", sha],
    ["seed", "--confirm-reviewed-pro-638"],
    ["seed", "--confirm-reviewed-pro-638", sha.slice(0, 39)],
    ["seed", "--confirm-reviewed-pro-638", sha.toUpperCase()],
    ["seed", "--confirm-reviewed-pro-638", `${sha}0`],
    ["seed", "--confirm-reviewed-pro-638", sha, "extra"],
    ["report"],
    ["report", "not-a-uuid"],
    ["report", cycleId, "extra"],
    ["activate"],
    ["--confirm-reviewed-pro-638", sha],
  ])
    assert.equal(parseTrialArguments(refused), null, refused.join(" "));
});

test("the trial caps keep the worst case under the cycle cap, the Role-month cap and the budget", () => {
  assert.deepEqual(trialCaps, {
    companiesPerCycle: 2,
    cycleCapMicroUsd: 3_000_000,
    monthlyRoleCapMicroUsd: 5_000_000,
    profilesPerCompany: 5,
  });
  const worstCase = trialWorstCase(trialCaps, reserves);
  // Two lookups and two searches, four persona attempts and, with ten profiles
  // in batches of eight, four judge attempts, each at its reserve.
  assert.deepEqual(worstCase, {
    exaMicroUsd: 28_000,
    judgeMicroUsd: 800_000,
    personaMicroUsd: 200_000,
    totalMicroUsd: 1_028_000,
  });
  assert.equal(judgementBatchRowCap, 8);
  assert.ok(worstCase.totalMicroUsd < trialCaps.cycleCapMicroUsd);
  assert.ok(trialCaps.cycleCapMicroUsd < trialCaps.monthlyRoleCapMicroUsd);
  assert.ok(trialCaps.monthlyRoleCapMicroUsd < trialOwnerBudgetMicroUsd);
  assert.equal(trialOwnerBudgetMicroUsd, 20_000_000);
  assert.equal(trialCapsAreOrdered(trialCaps, worstCase), true);
});

test("a changed reserve or cap that breaks the ordering blocks the trial", () => {
  const pricey = trialWorstCase(trialCaps, {
    ...reserves,
    judgeAttemptMicroUsd: 900_000,
  });
  assert.equal(trialCapsAreOrdered(trialCaps, pricey), false);
  const worstCase = trialWorstCase(trialCaps, reserves);
  assert.equal(
    trialCapsAreOrdered(
      { ...trialCaps, cycleCapMicroUsd: 6_000_000 },
      worstCase,
    ),
    false,
  );
  assert.equal(
    trialCapsAreOrdered(
      { ...trialCaps, monthlyRoleCapMicroUsd: 25_000_000 },
      worstCase,
    ),
    false,
  );
});

const cleanTexts: EnvironmentTexts = {
  process: {},
  root: "APP_ENV=local\nOPENAI_API_KEY=\n",
  web: "OPENAI_API_KEY=\nEXA_SEARCH_AVAILABLE=\n",
  workflows:
    "APP_ENV=local\nOPENAI_API_KEY=sk-test-never-printed\nINSTANTLY_API_KEY=\nSLACK_BOT_TOKEN=''\n",
};

test("a blank or absent watched name passes, whatever else is set", () => {
  assert.deepEqual(findWatchedEnvironment(cleanTexts), []);
  assert.deepEqual(
    findWatchedEnvironment({ ...cleanTexts, workflows: null, root: null }),
    [],
  );
});

test("every watched name that is set blocks, by name and place only", () => {
  for (const name of watchedEnvironmentNames) {
    const secret = `value-for-${name.toLowerCase()}`;
    for (const source of ["root", "web", "workflows"] as const) {
      const texts = { ...cleanTexts, [source]: `${name}=${secret}\n` };
      const found = findWatchedEnvironment(texts);
      assert.deepEqual(found, [{ name, source }], `${name} in ${source}`);
      assert.equal(JSON.stringify(found).includes(secret), false);
    }
    const found = findWatchedEnvironment({
      ...cleanTexts,
      process: { [name]: secret },
    });
    assert.deepEqual(found, [{ name, source: "process" }]);
    assert.equal(JSON.stringify(found).includes(secret), false);
  }
  assert.deepEqual(
    findWatchedEnvironment({
      ...cleanTexts,
      process: { SLACK_BOT_TOKEN: " " },
    }),
    [],
  );
});

test("the web app must hold no provider key, while the workers may", () => {
  assert.deepEqual(
    findWatchedEnvironment({ ...cleanTexts, web: "OPENAI_API_KEY=sk-x\n" }),
    [{ name: "OPENAI_API_KEY", source: "web" }],
  );
  assert.deepEqual(
    findWatchedEnvironment({ ...cleanTexts, web: "EXA_SEARCH_AVAILABLE=1\n" }),
    [{ name: "EXA_SEARCH_AVAILABLE", source: "web" }],
  );
  assert.deepEqual(
    findWatchedEnvironment({
      ...cleanTexts,
      process: { EXA_API_KEY: "exa-x", OPENAI_API_KEY: "sk-x" },
    }),
    [],
  );
});

test("provider key presence names the key and the place, never the value", () => {
  const presence = providerKeyPresence({
    ...cleanTexts,
    process: { EXA_API_KEY: "exa-secret-never-printed" },
  });
  assert.deepEqual(presence, [
    { name: "EXA_API_KEY", presentIn: ["process"] },
    { name: "OPENAI_API_KEY", presentIn: ["workflows"] },
  ]);
  assert.equal(JSON.stringify(presence).includes("never-printed"), false);
});

test("readiness is only off when the workers report every sending flag false", () => {
  const flags = {
    contactEnrichmentEnabled: false,
    instantlyProviderExecutionEnabled: false,
    sendingReleaseEnabled: false,
    slackClientApprovalEnabled: false,
    snd06InactiveCampaignEnabled: false,
    status: "ready",
  };
  assert.equal(evaluateReadiness(null), "not_running");
  assert.equal(evaluateReadiness(flags), "flags_off");
  for (const name of Object.keys(flags).filter((key) => key !== "status"))
    assert.equal(evaluateReadiness({ ...flags, [name]: true }), "flags_on");
  assert.equal(evaluateReadiness({ ...flags, status: "failed" }), "unreadable");
  assert.equal(evaluateReadiness({}), "unreadable");
  assert.equal(
    evaluateReadiness({ ...flags, sendingReleaseEnabled: undefined }),
    "unreadable",
  );
  assert.equal(evaluateReadiness([]), "unreadable");
});

function activePromptRows(): PromptSnapshot[] {
  return ["autonomous_sourcing_persona", "autonomous_sourcing_judgement"].map(
    (capability) => {
      const pin = reviewedLocalPrompts.find(
        (prompt) => prompt.capability === capability,
      )!;
      return {
        capability,
        id: pin.id,
        lifecycle: "active" as const,
        model: pin.model,
        schemaHash: pin.schemaHash,
        schemaJsonHash: pin.schemaHash,
        templateHash: pin.templateHash,
      };
    },
  );
}

test("exactly the pinned row of each prompt must be active", () => {
  assert.deepEqual(promptBlockers(activePromptRows()), []);
  const [persona, judgement] = activePromptRows() as [
    PromptSnapshot,
    PromptSnapshot,
  ];
  assert.deepEqual(promptBlockers([judgement]), [
    "autonomous_sourcing_persona_prompt_not_active",
  ]);
  assert.deepEqual(
    promptBlockers([{ ...persona, lifecycle: "inactive" }, judgement]),
    ["autonomous_sourcing_persona_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([persona, { ...judgement, lifecycle: "retired" }]),
    ["autonomous_sourcing_judgement_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      persona,
      judgement,
      {
        ...judgement,
        id: "a7000000-0000-4000-8000-000000000002",
      },
    ]),
    ["autonomous_sourcing_judgement_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([persona, { ...judgement, templateHash: "0".repeat(64) }]),
    ["autonomous_sourcing_judgement_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([{ ...persona, schemaJsonHash: "0".repeat(64) }, judgement]),
    ["autonomous_sourcing_persona_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([persona, { ...judgement, model: "gpt-5.6-luna" }]),
    ["autonomous_sourcing_judgement_prompt_not_active"],
  );
});

test("the fixture is synthetic and nothing in it states a protected attribute", () => {
  const texts = [
    trialRoleTitle,
    trialClientCompanyName,
    ...trialTargetCompanies,
    ...trialFixtureItems.companyBrain.map((item) => item.text),
    ...trialFixtureItems.roleBrain.map((item) => item.text),
  ];
  for (const text of texts)
    assert.equal(textMentionsProtectedAttribute(text), false, text);
  const sections = trialFixtureItems.roleBrain.map((item) => item.section);
  const count = (section: string) =>
    sections.filter((candidate) => candidate === section).length;
  assert.equal(count("must_have"), 3);
  assert.equal(count("anti_pattern"), 1);
  assert.equal(count("target_background"), 1);
  assert.equal(count("location_rule"), 1);
  assert.equal(count("seniority"), 1);
  assert.equal(count("target_company"), 2);
  assert.equal(trialFixtureItems.companyBrain.length, 3);
});

const sentinel = "sentinel-personal-text";

function rawReport(overrides: Partial<RawReport> = {}): RawReport {
  return {
    aiRuns: [
      {
        calls: "2",
        capability: "autonomous_sourcing_persona",
        costMicroUsd: "1000",
        costStatus: "reported",
        errorCode: null,
        inputTokens: "900",
        model: "gpt-5.6-luna",
        outputTokens: "300",
        promptVersionId: "a6000000-0000-4000-8000-000000000001",
        status: "succeeded",
      },
      {
        calls: 1,
        capability: "autonomous_sourcing_judgement",
        costMicroUsd: 150_000,
        costStatus: "reported",
        errorCode: null,
        inputTokens: 5_000,
        model: "gpt-6-sol",
        outputTokens: 1_000,
        promptVersionId: "a7000000-0000-4000-8000-000000000001",
        status: "succeeded",
      },
      {
        calls: 1,
        capability: "autonomous_sourcing_judgement",
        costMicroUsd: 0,
        costStatus: null,
        errorCode: "provider_unavailable",
        inputTokens: 0,
        model: "gpt-6-sol",
        outputTokens: 0,
        promptVersionId: "a7000000-0000-4000-8000-000000000001",
        status: "failed",
        // A column that was never selected must not survive the projection.
        profileName: sentinel,
      },
    ],
    batches: [
      { attempts: 2, costMicroUsd: 150_000, count: 1, status: "persisted" },
    ],
    cycle: {
      companiesPlanned: 2,
      costMicroUsd: 193_000,
      judgedCount: 4,
      judgementPromptVersionId: "a7000000-0000-4000-8000-000000000001",
      policyVersionId: "a5000000-0000-4000-8000-000000000002",
      profilesFound: 9,
      queuedCount: 2,
      searchesCount: 2,
      status: "completed",
      stopReason: null,
      headline: sentinel,
      name: sentinel,
      profileUrl: `https://example.invalid/${sentinel}`,
    },
    effects: [
      {
        count: 1,
        kind: "outbox",
        type: "provena/autonomous-sourcing-cycle.requested.v1",
      },
      { count: 1, kind: "job", type: "run-autonomous-sourcing-cycle-v1" },
    ],
    lookups: [
      { costMicroUsd: 14_000, costReported: 2, count: 2, status: "found" },
    ],
    personas: [{ attempts: 2, costMicroUsd: 1_000, count: 2, status: "ready" }],
    results: [
      { count: 6, status: "awaiting_judgement", text: sentinel },
      { count: 3, status: "queued" },
    ],
    searches: [
      {
        costMicroUsd: 14_000,
        count: 2,
        returnedCount: 10,
        status: "succeeded",
        url: sentinel,
      },
    ],
    trialPolicyId: "a5000000-0000-4000-8000-000000000002",
    ...overrides,
  };
}

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => [
    key,
    ...keysOf(child),
  ]);
}

test("the report projects an exact key set and drops every other column", () => {
  const report = projectTrialReport(rawReport());
  assert.deepEqual(Object.keys(report).sort(), [
    "aiRuns",
    "cycle",
    "judgementBatches",
    "lookups",
    "personas",
    "reconciliation",
    "results",
    "searches",
    "sideEffects",
    "totals",
  ]);
  assert.deepEqual(Object.keys(report.cycle).sort(), [
    "companiesPlanned",
    "costMicroUsd",
    "judgedCount",
    "judgementPromptVersionId",
    "policyVersionId",
    "profilesFound",
    "queuedCount",
    "ranUnderTrialPolicy",
    "searchesCount",
    "status",
    "stopReason",
  ]);
  for (const run of report.aiRuns)
    assert.deepEqual(Object.keys(run).sort(), [
      "calls",
      "capability",
      "costMicroUsd",
      "costStatuses",
      "errorCodes",
      "inputTokens",
      "model",
      "outputTokens",
      "promptVersionId",
      "statuses",
    ]);
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes(sentinel), false);
  for (const forbidden of [
    "name",
    "url",
    "headline",
    "text",
    "profileName",
    "profileUrl",
    "email",
  ])
    assert.equal(keysOf(report).includes(forbidden), false, forbidden);
});

test("the report groups calls by capability, prompt and model and adds up the cost", () => {
  const report = projectTrialReport(rawReport());
  assert.equal(report.aiRuns.length, 2);
  const [judge, persona] = report.aiRuns;
  assert.equal(persona?.capability, "autonomous_sourcing_persona");
  assert.deepEqual(judge, {
    calls: 2,
    capability: "autonomous_sourcing_judgement",
    costMicroUsd: 150_000,
    costStatuses: { none: 1, reported: 1 },
    errorCodes: { provider_unavailable: 1 },
    inputTokens: 5_000,
    model: "gpt-6-sol",
    outputTokens: 1_000,
    promptVersionId: "a7000000-0000-4000-8000-000000000001",
    statuses: { failed: 1, succeeded: 1 },
  });
  assert.deepEqual(report.results, { awaiting_judgement: 6, queued: 3 });
  assert.equal(report.lookups.costReported, 2);
  assert.equal(report.searches.returnedCount, 10);
  assert.equal(report.cycle.ranUnderTrialPolicy, true);
  assert.deepEqual(report.totals, {
    cycleUsd: 0.193,
    exaUsd: 0.028,
    openaiUsd: 0.151,
    unexpectedSideEffectTypes: [],
  });
});

test("the report reconciles the cycle cost with its parts and flags other side effects", () => {
  const report = projectTrialReport(rawReport());
  assert.deepEqual(report.reconciliation, {
    cycleMicroUsd: 193_000,
    differenceMicroUsd: 14_000,
    openaiRecordedMicroUsd: 151_000,
    openaiRunsMicroUsd: 151_000,
    partsMicroUsd: 179_000,
  });
  const other = projectTrialReport(
    rawReport({
      effects: [
        ...rawReport().effects,
        { count: 1, kind: "outbox", type: "provena/slack.notify.v1" },
      ],
      trialPolicyId: "a5000000-0000-4000-8000-000000000009",
    }),
  );
  assert.deepEqual(other.totals.unexpectedSideEffectTypes, [
    "provena/slack.notify.v1",
  ]);
  assert.equal(other.cycle.ranUnderTrialPolicy, false);
});

test("the report refuses rows it cannot read", () => {
  assert.throws(() => projectTrialReport(rawReport({ cycle: undefined })));
  assert.throws(() =>
    projectTrialReport(
      rawReport({
        lookups: [
          { costMicroUsd: "12.5", costReported: 0, count: 1, status: "x" },
        ],
      }),
    ),
  );
});

const runtime: ActiveLocalSupabaseRuntime = {
  desktop: false,
  docker: {
    createNetwork: () => true,
    inspectNetwork: () => ({ state: "absent" }),
    inspectProjectContainers: () => ({ state: "absent" }),
    removeNetwork: (): never => {
      throw new Error("the trial must not remove the Docker network");
    },
    removeProjectContainers: () => true,
  },
  identity: localSupabaseIdentity,
  runSupabase: () => ({ signal: null, status: 0, stdout: "" }),
};

function snapshot(overrides: Partial<PreviewSnapshot> = {}): PreviewSnapshot {
  return {
    openCycles: 0,
    pendingJobs: 0,
    pendingOutbox: 0,
    prompts: activePromptRows(),
    reserves,
    revision: MAX_SCHEMA_REVISION,
    trialPolicies: 0,
    ...overrides,
  };
}

interface Harness {
  readonly calls: {
    close: number;
    dispose: number;
    probe: number;
    seed: number;
    session: number;
  };
  readonly dependencies: TrialDependencies;
}

interface HarnessOptions {
  readonly agentMember?: string | null;
  readonly commit?: string;
  readonly matches?: boolean;
  readonly probe?: unknown;
  readonly report?: RawReport | null;
  readonly sessionFailure?: boolean;
  readonly snapshot?: PreviewSnapshot;
  readonly texts?: EnvironmentTexts;
  readonly topology?: "ready" | "unsafe";
  readonly treeClean?: boolean;
}

function harness(options: HarnessOptions = {}): Harness {
  const calls = { close: 0, dispose: 0, probe: 0, seed: 0, session: 0 };
  const seeded: SeedResult = {
    companyId: "00000000-0000-4000-8000-000000063811",
    policyVersionId: "00000000-0000-4000-8000-000000063812",
    roleId: "00000000-0000-4000-8000-000000063813",
    trialStartedAt: "2026-11-20 10:00:00+00",
  };
  const database: TrialDatabase = {
    close: async () => {
      calls.close += 1;
    },
    readPreview: async () => options.snapshot ?? snapshot(),
    readReport: async () =>
      options.report === undefined ? rawReport() : options.report,
    seed: async () => {
      calls.seed += 1;
      return seeded;
    },
  };
  return {
    calls,
    dependencies: {
      createDatabase: () => database,
      environmentTexts: async () => options.texts ?? cleanTexts,
      prepareSession: () => {
        calls.session += 1;
        return options.sessionFailure === true
          ? { failure: "busy" }
          : {
              session: {
                dispose: () => {
                  calls.dispose += 1;
                  return true;
                },
                runtime,
              },
            };
      },
      probeReadiness: async () => {
        calls.probe += 1;
        return options.probe === undefined ? null : options.probe;
      },
      readAgentMemberId: async () =>
        options.agentMember === undefined
          ? "00000000-0000-4000-8000-000000063810"
          : options.agentMember,
      readCommit: () => options.commit ?? sha,
      trackedCodeMatches: () => options.matches ?? true,
      treeClean: () => options.treeClean ?? true,
      verifyTopology: async () => ({ state: options.topology ?? "ready" }),
    },
  };
}

test("a clean stack previews with no blocker, the caps and the worst case", async () => {
  const { calls, dependencies } = harness();
  const preview = await previewTrial(dependencies);
  assert.ok(preview);
  assert.deepEqual(preview.blockers, []);
  assert.equal(preview.commit, sha);
  assert.deepEqual(preview.caps, trialCaps);
  assert.equal(preview.worstCase.totalMicroUsd, 1_028_000);
  assert.equal(preview.readiness, "not_running");
  assert.equal(preview.schemaRevision, MAX_SCHEMA_REVISION);
  assert.deepEqual(preview.fixture.targetCompanies, ["Datadog", "HubSpot"]);
  assert.equal(calls.dispose, 1);
  assert.equal(calls.close, 1);
  assert.equal(calls.seed, 0);
  assert.equal(
    JSON.stringify(preview).includes("sk-test-never-printed"),
    false,
  );
});

test("preview names a blocker for each unsafe condition", async () => {
  const cases: readonly (readonly [string, HarnessOptions])[] = [
    [
      "schema_revision_mismatch",
      { snapshot: snapshot({ revision: "20260101000000" }) },
    ],
    [
      "autonomous_sourcing_persona_prompt_not_active",
      {
        snapshot: snapshot({
          prompts: activePromptRows().filter(
            (row) => row.capability !== "autonomous_sourcing_persona",
          ),
        }),
      },
    ],
    ["agent_session_missing", { agentMember: null }],
    ["open_cycle", { snapshot: snapshot({ openCycles: 1 }) }],
    ["pending_work", { snapshot: snapshot({ pendingOutbox: 1 }) }],
    ["pending_work", { snapshot: snapshot({ pendingJobs: 1 }) }],
    ["trial_already_seeded", { snapshot: snapshot({ trialPolicies: 1 }) }],
    [
      "environment_flag_set",
      { texts: { ...cleanTexts, workflows: "SLACK_BOT_TOKEN=xoxb-secret\n" } },
    ],
    [
      "readiness_flags_on",
      {
        probe: {
          contactEnrichmentEnabled: false,
          instantlyProviderExecutionEnabled: true,
          sendingReleaseEnabled: false,
          slackClientApprovalEnabled: false,
          snd06InactiveCampaignEnabled: false,
          status: "ready",
        },
      },
    ],
    ["readiness_unreadable", { probe: {} }],
    [
      "caps_not_ordered",
      {
        snapshot: snapshot({
          reserves: { ...reserves, judgeAttemptMicroUsd: 900_000 },
        }),
      },
    ],
    ["tree_dirty", { treeClean: false }],
  ];
  for (const [blocker, options] of cases) {
    const preview = await previewTrial(harness(options).dependencies);
    assert.ok(preview, blocker);
    assert.ok(preview.blockers.includes(blocker), blocker);
  }
});

test("a leaked key is reported by name and place and never by value", async () => {
  const preview = await previewTrial(
    harness({
      texts: {
        ...cleanTexts,
        process: { INSTANTLY_API_KEY: "instantly-secret-never-printed" },
      },
    }).dependencies,
  );
  assert.ok(preview);
  assert.deepEqual(preview.environment.setWhereBlankRequired, [
    { name: "INSTANTLY_API_KEY", source: "process" },
  ]);
  assert.equal(JSON.stringify(preview).includes("never-printed"), false);
});

test("a stack that is not the owned local one has no preview", async () => {
  assert.equal(
    await previewTrial(harness({ topology: "unsafe" }).dependencies),
    null,
  );
  assert.equal(
    await previewTrial(harness({ sessionFailure: true }).dependencies),
    null,
  );
  const unsafe = harness({ topology: "unsafe" });
  await previewTrial(unsafe.dependencies);
  assert.equal(unsafe.calls.dispose, 1);
});

test("seed refuses any commit that is not the clean HEAD and writes nothing", async () => {
  const other = "f".repeat(40);
  const notHead = harness({ commit: sha });
  assert.deepEqual(await seedTrial(notHead.dependencies, other), {
    failure: "commit_is_not_head",
  });
  const changed = harness({ matches: false });
  assert.deepEqual(await seedTrial(changed.dependencies, sha), {
    failure: "tracked_code_differs",
  });
  assert.deepEqual(await seedTrial(harness().dependencies, "abc"), {
    failure: "invalid_commit",
  });
  const dirty = harness({ treeClean: false });
  assert.deepEqual(await seedTrial(dirty.dependencies, sha), {
    failure: "preview_blocked",
  });
  for (const run of [notHead, changed, dirty]) assert.equal(run.calls.seed, 0);
});

test("seed refuses when the preview is blocked, a trial was seeded or a key is set", async () => {
  for (const options of [
    { snapshot: snapshot({ trialPolicies: 1 }) },
    { snapshot: snapshot({ openCycles: 1 }) },
    { texts: { ...cleanTexts, root: "TRIAGE_REPLY_SEND_ENABLED=1\n" } },
    { agentMember: null },
  ] satisfies readonly HarnessOptions[]) {
    const run = harness(options);
    assert.deepEqual(await seedTrial(run.dependencies, sha), {
      failure: "preview_blocked",
    });
    assert.equal(run.calls.seed, 0);
  }
});

test("seed writes once for the clean HEAD and returns identifiers only", async () => {
  const run = harness();
  const outcome = await seedTrial(run.dependencies, sha);
  assert.ok("seeded" in outcome);
  assert.deepEqual(Object.keys(outcome.seeded).sort(), [
    "companyId",
    "policyVersionId",
    "roleId",
    "trialStartedAt",
  ]);
  assert.equal(run.calls.seed, 1);
  assert.equal(run.calls.dispose, 2);
});

test("report reads one cycle and reports a missing one without detail", async () => {
  const run = harness();
  const outcome = await reportTrial(run.dependencies, cycleId);
  assert.ok("report" in outcome);
  assert.equal(outcome.report.cycle.status, "completed");
  assert.equal(run.calls.dispose, 1);
  assert.deepEqual(
    await reportTrial(harness({ report: null }).dependencies, cycleId),
    { failure: "cycle_not_found" },
  );
  assert.deepEqual(
    await reportTrial(
      harness({ report: rawReport({ cycle: undefined }) }).dependencies,
      cycleId,
    ),
    { failure: "report_failed" },
  );
});

test("the command line prints JSON on success and a fixed cause on failure", async () => {
  const lines: string[] = [];
  const errors: string[] = [];
  const write = (line: string) => lines.push(line);
  const writeError = (line: string) => errors.push(line);

  assert.equal(
    await runAutonomousSourcingTrialCli(
      [],
      harness().dependencies,
      write,
      writeError,
    ),
    0,
  );
  assert.equal(JSON.parse(lines.at(-1) ?? "").blockers.length, 0);

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["preview"],
      harness({ treeClean: false }).dependencies,
      write,
      writeError,
    ),
    1,
  );
  assert.deepEqual(JSON.parse(lines.at(-1) ?? "").blockers, ["tree_dirty"]);

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["seed", "--confirm-reviewed-pro-638", sha],
      harness().dependencies,
      write,
      writeError,
    ),
    0,
  );
  assert.equal(JSON.parse(lines.at(-1) ?? "").roleId.length, 36);

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["report", cycleId],
      harness().dependencies,
      write,
      writeError,
    ),
    0,
  );
  assert.equal(JSON.parse(lines.at(-1) ?? "").cycle.status, "completed");

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["seed", sha],
      harness().dependencies,
      write,
      writeError,
    ),
    2,
  );
  assert.match(errors.at(-1) ?? "", /^Usage: /u);

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["report", cycleId],
      harness({ report: null }).dependencies,
      write,
      writeError,
    ),
    1,
  );
  assert.equal(
    errors.at(-1),
    "The autonomous sourcing trial did not complete. Cause: cycle_not_found.",
  );
});
