import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPolicyDefaults,
  checkAutonomousSourcingPolicySettings,
  isValidRoleBrainSeniorityBand,
} from "@provena/domain";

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
  trialPolicyChanges,
  trialSeniorityBand,
  buildEventPayloadKeys,
  buildJobInputKeys,
  maximumBuildLookups,
  projectBuildReport,
  reportBuildTrial,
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
  type RawBuildReport,
  type RawReport,
  type SeedResult,
  type TrialDatabase,
  type TrialDependencies,
  type TrialReserves,
} from "./autonomous-sourcing-trial.js";

const sha = "0123456789abcdef0123456789abcdef01234567";
const cycleId = "00000000-0000-4000-8000-000000063801";
const buildId = "00000000-0000-4000-8000-000000064401";
const reserves: TrialReserves = {
  agentBuildMicroUsd: 500_000,
  exaLookupMicroUsd: 7_000,
  exaSearchMicroUsd: 7_000,
  judgeAttemptMicroUsd: 200_000,
  learningAttemptMicroUsd: 250_000,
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
    parseTrialArguments(["seed", "--confirm-reviewed-pro-647", sha]),
    { command: "seed", commit: sha },
  );
  assert.deepEqual(
    parseTrialArguments(["--", "seed", "--confirm-reviewed-pro-647", sha]),
    { command: "seed", commit: sha },
  );
  assert.deepEqual(parseTrialArguments(["report", cycleId]), {
    command: "report",
    cycleId,
  });
  assert.deepEqual(parseTrialArguments(["--", "report-build", buildId]), {
    command: "report-build",
    buildId,
  });
});

test("seed needs the PRO-647 confirmation and a full lowercase commit, and report a UUID", () => {
  for (const refused of [
    ["seed"],
    ["seed", sha],
    ["seed", "--confirm-reviewed-local", sha],
    ["seed", "--confirm-reviewed-pro-647"],
    ["seed", "--confirm-reviewed-pro-647", sha.slice(0, 39)],
    ["seed", "--confirm-reviewed-pro-647", sha.toUpperCase()],
    ["seed", "--confirm-reviewed-pro-647", `${sha}0`],
    ["seed", "--confirm-reviewed-pro-647", sha, "extra"],
    ["seed", "--confirm-reviewed-pro-648", sha],
    ["seed", "--confirm-reviewed-pro-644", sha],
    ["seed", "--confirm-reviewed-pro-638", sha],
    ["report"],
    ["report", "not-a-uuid"],
    ["report", cycleId, "extra"],
    ["report-build"],
    ["report-build", "not-a-uuid"],
    ["report-build", buildId, "extra"],
    ["activate"],
    ["--confirm-reviewed-pro-647", sha],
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
  // The build: the agent at its reserve and one lookup for each of the most
  // companies it may propose. The cycle: two lookups and two searches, four
  // persona attempts and, with ten profiles in batches of eight, four judge
  // attempts, each at its reserve. The learning run: two attempts at its reserve.
  assert.equal(maximumBuildLookups, 40);
  assert.deepEqual(worstCase, {
    agentMicroUsd: 500_000,
    buildLookupsMicroUsd: 280_000,
    buildMicroUsd: 780_000,
    cycleLookupsMicroUsd: 14_000,
    cycleMicroUsd: 1_028_000,
    judgeMicroUsd: 800_000,
    learningMicroUsd: 500_000,
    personaMicroUsd: 200_000,
    searchesMicroUsd: 14_000,
    totalMicroUsd: 2_308_000,
  });
  assert.equal(judgementBatchRowCap, 8);
  assert.ok(worstCase.cycleMicroUsd < trialCaps.cycleCapMicroUsd);
  assert.ok(worstCase.totalMicroUsd < trialCaps.monthlyRoleCapMicroUsd);
  assert.ok(trialCaps.cycleCapMicroUsd < trialCaps.monthlyRoleCapMicroUsd);
  assert.ok(trialCaps.monthlyRoleCapMicroUsd < trialOwnerBudgetMicroUsd);
  assert.equal(trialOwnerBudgetMicroUsd, 10_000_000);
  assert.equal(trialCapsAreOrdered(trialCaps, worstCase), true);
});

test("a changed reserve or cap that breaks the ordering blocks the trial", () => {
  const pricey = trialWorstCase(trialCaps, {
    ...reserves,
    judgeAttemptMicroUsd: 900_000,
  });
  assert.equal(trialCapsAreOrdered(trialCaps, pricey), false);
  // The cycle fits its cap, but the build and the cycle together do not fit the
  // Role-month cap.
  const dearAgent = trialWorstCase(trialCaps, {
    ...reserves,
    agentBuildMicroUsd: 4_500_000,
  });
  assert.ok(dearAgent.cycleMicroUsd < trialCaps.cycleCapMicroUsd);
  assert.equal(trialCapsAreOrdered(trialCaps, dearAgent), false);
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
  }
  assert.deepEqual(
    findWatchedEnvironment({ ...cleanTexts, root: "SLACK_BOT_TOKEN= \n" }),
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
      workflows: "EXA_API_KEY=exa-x\nOPENAI_API_KEY=sk-x\n",
    }),
    [],
  );
});

test("provider key presence names the key and the place, never the value", () => {
  const presence = providerKeyPresence({
    ...cleanTexts,
    workflows: "EXA_API_KEY=exa-secret-never-printed\nOPENAI_API_KEY=sk-x\n",
  });
  assert.deepEqual(presence, [
    { name: "EXA_API_KEY", presentIn: ["workflows"] },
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
  return [
    "autonomous_sourcing_target_companies",
    "autonomous_sourcing_persona",
    "autonomous_sourcing_judgement",
    "autonomous_sourcing_learning",
  ].map((capability) => {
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
  });
}

test("exactly the pinned row of each prompt must be active", () => {
  assert.deepEqual(promptBlockers(activePromptRows()), []);
  const [targetCompanies, persona, judgement, learning] =
    activePromptRows() as [
      PromptSnapshot,
      PromptSnapshot,
      PromptSnapshot,
      PromptSnapshot,
    ];
  assert.deepEqual(promptBlockers([persona, judgement, learning]), [
    "autonomous_sourcing_target_companies_prompt_not_active",
  ]);
  assert.deepEqual(promptBlockers([targetCompanies, judgement, learning]), [
    "autonomous_sourcing_persona_prompt_not_active",
  ]);
  assert.deepEqual(promptBlockers([targetCompanies, persona, judgement]), [
    "autonomous_sourcing_learning_prompt_not_active",
  ]);
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      judgement,
      { ...learning, lifecycle: "inactive" },
    ]),
    ["autonomous_sourcing_learning_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      judgement,
      { ...learning, lifecycle: "retired" },
    ]),
    ["autonomous_sourcing_learning_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      judgement,
      learning,
      { ...learning, id: "a9000000-0000-4000-8000-000000000f03" },
    ]),
    ["autonomous_sourcing_learning_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      judgement,
      { ...learning, templateHash: "0".repeat(64) },
    ]),
    ["autonomous_sourcing_learning_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      { ...targetCompanies, lifecycle: "inactive" },
      persona,
      judgement,
      learning,
    ]),
    ["autonomous_sourcing_target_companies_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      { ...judgement, lifecycle: "retired" },
      learning,
    ]),
    ["autonomous_sourcing_judgement_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      persona,
      judgement,
      learning,
      { ...targetCompanies, id: "a8000000-0000-4000-8000-000000000f03" },
    ]),
    ["autonomous_sourcing_target_companies_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      { ...targetCompanies, templateHash: "0".repeat(64) },
      persona,
      judgement,
      learning,
    ]),
    ["autonomous_sourcing_target_companies_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      targetCompanies,
      { ...persona, schemaJsonHash: "0".repeat(64) },
      judgement,
      learning,
    ]),
    ["autonomous_sourcing_persona_prompt_not_active"],
  );
  assert.deepEqual(
    promptBlockers([
      { ...targetCompanies, model: "gpt-5.6-luna" },
      persona,
      judgement,
      learning,
    ]),
    ["autonomous_sourcing_target_companies_prompt_not_active"],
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
  // The switch and every cycle refuse a Role Brain with no band, so the trial's must be valid.
  assert.equal(isValidRoleBrainSeniorityBand(trialSeniorityBand), true);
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

test("the learning run's event and job are expected side effects", () => {
  const report = projectTrialReport(
    rawReport({
      effects: [
        ...rawReport().effects,
        {
          count: 1,
          kind: "outbox",
          type: "provena/autonomous-sourcing-learnings.update.requested.v1",
        },
        {
          count: 1,
          kind: "job",
          type: "update-autonomous-sourcing-learnings-v1",
        },
      ],
    }),
  );
  assert.deepEqual(report.totals.unexpectedSideEffectTypes, []);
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

function rawBuildReport(
  overrides: Partial<RawBuildReport> = {},
): RawBuildReport {
  return {
    aiRuns: [
      {
        calls: "1",
        costMicroUsd: "180000",
        costStatus: "calculated",
        errorCode: null,
        inputTokens: "40000",
        model: "gpt-6-sol",
        outputTokens: "9000",
        status: "succeeded",
        toolCalls: "5",
        // A column that was never selected must not survive the projection.
        outputJson: sentinel,
      },
    ],
    build: {
      aiCostMicroUsd: "180000",
      answerDetail: {
        drops: { domain_cleared: 2, name_unusable: 0, repeated_company: 1 },
        issues: [
          { code: "domain_cleared", path: "recommended.3.domain" },
          { code: "repeated_company", path: "recommended.7" },
        ],
        kept: { antiPatternExclusions: 1, clientAffiliates: 1, recommended: 8 },
        reason: null,
        received: {
          antiPatternExclusions: 1,
          clientAffiliates: 1,
          recommended: 9,
        },
        result: "kept",
        schemaVersion: 1,
      },
      aiRunId: "00000000-0000-4000-8000-000000064402",
      companiesPerCycle: 2,
      cycleStartOutcome: "opened",
      errorCode: null,
      jobRunId: "00000000-0000-4000-8000-000000064403",
      monthlyCapMicroUsd: "5000000",
      openCycleOnFinish: true,
      openedCycleId: "00000000-0000-4000-8000-000000064404",
      promptVersionId: "a8000000-0000-4000-8000-000000000001",
      roleId: "00000000-0000-4000-8000-000000064405",
      roleMonthSpendMicroUsd: "260000",
      status: "completed",
      triggerKind: "switch_on",
      companyName: sentinel,
    },
    job: {
      errorCode: null,
      executionAttempts: 1,
      inputKeys: [...buildJobInputKeys],
      status: "succeeded",
    },
    lookupTiming: {
      mostLookupsPerProposal: "1",
      proposalsSavedBeforeFirstLookup: true,
      runSettledBeforeFirstLookup: true,
    },
    lookups: [
      {
        costMicroUsd: "28000",
        costReported: "3",
        count: "4",
        status: "resolved",
      },
      {
        costMicroUsd: "0",
        costReported: "0",
        count: "1",
        status: "unresolved",
      },
    ],
    outbox: { payloadKeys: [...buildEventPayloadKeys] },
    proposals: [
      {
        confirmationStatus: "confirmed",
        count: "3",
        dropCode: "none",
        hasExclusion: false,
        hasTarget: true,
        kind: "recommended",
        mergeOutcome: "added",
        reason: sentinel,
      },
      {
        confirmationStatus: "not_confirmed",
        count: "1",
        dropCode: "no_match",
        hasExclusion: false,
        hasTarget: false,
        kind: "recommended",
        mergeOutcome: "none",
        name: sentinel,
      },
      {
        confirmationStatus: "none",
        count: "1",
        dropCode: "none",
        hasExclusion: true,
        hasTarget: false,
        kind: "client_affiliate",
        mergeOutcome: "none",
      },
    ],
    ...overrides,
  };
}

test("the build report projects an exact key set and no company text", () => {
  const report = projectBuildReport(buildId, rawBuildReport());
  assert.deepEqual(Object.keys(report).sort(), [
    "aiRuns",
    "answer",
    "build",
    "checks",
    "job",
    "lookups",
    "proposals",
    "totals",
  ]);
  assert.deepEqual(Object.keys(report.build).sort(), [
    "aiCostMicroUsd",
    "aiRunId",
    "companiesCapForCycle",
    "cycleStartOutcome",
    "errorCode",
    "id",
    "jobRunId",
    "monthlyCapMicroUsd",
    "openCycleOnFinish",
    "openedCycleId",
    "promptVersionId",
    "roleId",
    "roleMonthSpendMicroUsd",
    "status",
    "triggerKind",
  ]);
  assert.deepEqual(Object.keys(report.proposals).sort(), [
    "confirmation",
    "dropCodes",
    "exclusionsWritten",
    "kinds",
    "merge",
    "notConfirmedWithTarget",
    "total",
    "withTarget",
  ]);
  assert.equal(JSON.stringify(report).includes(sentinel), false);
  for (const forbidden of [
    "name",
    "companyName",
    "reason",
    "domain",
    "outputJson",
    "text",
    "url",
  ])
    assert.equal(keysOf(report).includes(forbidden), false, forbidden);
});

test("the build report counts proposals by code and adds up the build cost", () => {
  const report = projectBuildReport(buildId, rawBuildReport());
  assert.deepEqual(report.proposals, {
    confirmation: { confirmed: 3, none: 1, not_confirmed: 1 },
    dropCodes: { no_match: 1, none: 4 },
    exclusionsWritten: 1,
    kinds: { client_affiliate: 1, recommended: 4 },
    merge: { added: 3, none: 2 },
    notConfirmedWithTarget: 0,
    total: 5,
    withTarget: 3,
  });
  assert.deepEqual(report.lookups, {
    costMicroUsd: 28_000,
    costReported: 3,
    mostPerProposal: 1,
    statuses: { resolved: 4, unresolved: 1 },
    total: 5,
  });
  assert.deepEqual(report.aiRuns.statuses, { succeeded: 1 });
  assert.deepEqual(report.totals, {
    agentUsd: 0.18,
    buildUsd: 0.208,
    lookupsUsd: 0.028,
  });
  assert.equal(
    report.build.openedCycleId,
    "00000000-0000-4000-8000-000000064404",
  );
});

test("every acceptance check holds for a clean build and fails for a broken one", () => {
  assert.deepEqual(projectBuildReport(buildId, rawBuildReport()).checks, {
    atMostOneLookupPerProposal: true,
    backgroundMessagesHoldIdsOnly: true,
    buildCostEqualsAgentRunCost: true,
    costSettledBeforeAnyLookup: true,
    notConfirmedNeverATarget: true,
    oneAgentCallAtMost: true,
    proposalsSavedBeforeAnyLookup: true,
  });
  const base = rawBuildReport();
  const failing = (overrides: Partial<RawBuildReport>, check: string) => {
    const checks = projectBuildReport(buildId, rawBuildReport(overrides))
      .checks as Record<string, boolean | null>;
    assert.equal(checks[check], false, check);
  };
  failing({ aiRuns: [...base.aiRuns, ...base.aiRuns] }, "oneAgentCallAtMost");
  failing(
    {
      lookupTiming: { ...base.lookupTiming, mostLookupsPerProposal: 2 },
    },
    "atMostOneLookupPerProposal",
  );
  failing(
    {
      lookupTiming: {
        ...base.lookupTiming,
        proposalsSavedBeforeFirstLookup: false,
      },
    },
    "proposalsSavedBeforeAnyLookup",
  );
  failing(
    {
      lookupTiming: {
        ...base.lookupTiming,
        runSettledBeforeFirstLookup: false,
      },
    },
    "costSettledBeforeAnyLookup",
  );
  failing(
    { outbox: { payloadKeys: [...buildEventPayloadKeys, "companyName"] } },
    "backgroundMessagesHoldIdsOnly",
  );
  failing(
    {
      job: {
        ...(base.job as Record<string, unknown>),
        inputKeys: [...buildJobInputKeys, "reason"],
      },
    },
    "backgroundMessagesHoldIdsOnly",
  );
  failing(
    {
      proposals: [
        ...base.proposals,
        {
          confirmationStatus: "not_confirmed",
          count: 1,
          dropCode: "no_match",
          hasExclusion: false,
          hasTarget: true,
          kind: "recommended",
          mergeOutcome: "none",
        },
      ],
    },
    "notConfirmedNeverATarget",
  );
  failing(
    {
      build: { ...(base.build as Record<string, unknown>), aiCostMicroUsd: 1 },
    },
    "buildCostEqualsAgentRunCost",
  );
});

test("the build report carries the answer's detail as counts, codes and paths only", () => {
  const { answer } = projectBuildReport(buildId, rawBuildReport());
  assert.deepEqual(answer, {
    drops: { domain_cleared: 2, repeated_company: 1 },
    issues: [
      { code: "domain_cleared", path: "recommended.3.domain" },
      { code: "repeated_company", path: "recommended.7" },
    ],
    invalidReason: null,
    kept: { antiPatternExclusions: 1, clientAffiliates: 1, recommended: 8 },
    received: { antiPatternExclusions: 1, clientAffiliates: 1, recommended: 9 },
    result: "kept",
  });
  const withoutDetail = rawBuildReport();
  assert.equal(
    projectBuildReport(buildId, {
      ...withoutDetail,
      build: { ...withoutDetail.build, answerDetail: null },
    }).answer,
    null,
  );
  // A code or a path that could carry text is refused, never printed.
  for (const issue of [
    { code: "Acme Payments", path: "recommended.0" },
    { code: "domain_cleared", path: "Acme Payments" },
    { code: "domain_cleared", path: "recommended.0.domain.extra" },
  ])
    assert.throws(() =>
      projectBuildReport(buildId, {
        ...withoutDetail,
        build: {
          ...withoutDetail.build,
          answerDetail: {
            drops: {},
            issues: [issue],
            kept: null,
            reason: "output_invalid",
            received: null,
            result: "invalid",
          },
        },
      }),
    );
});

test("a build with no lookup yet has no ordering to judge, and a missing build is refused", () => {
  const checks = projectBuildReport(
    buildId,
    rawBuildReport({
      lookups: [],
      lookupTiming: {
        mostLookupsPerProposal: null,
        proposalsSavedBeforeFirstLookup: null,
        runSettledBeforeFirstLookup: null,
      },
    }),
  ).checks;
  assert.equal(checks.proposalsSavedBeforeAnyLookup, null);
  assert.equal(checks.costSettledBeforeAnyLookup, null);
  assert.equal(checks.atMostOneLookupPerProposal, true);
  assert.throws(() =>
    projectBuildReport(buildId, rawBuildReport({ build: undefined })),
  );
  assert.throws(() =>
    projectBuildReport(
      buildId,
      rawBuildReport({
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
  readonly buildReport?: RawBuildReport | null;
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
    readBuildReport: async () =>
      options.buildReport === undefined
        ? rawBuildReport()
        : options.buildReport,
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
  assert.equal(preview.worstCase.totalMicroUsd, 2_308_000);
  assert.equal(preview.ownerBudgetMicroUsd, 10_000_000);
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
    [
      "autonomous_sourcing_target_companies_prompt_not_active",
      {
        snapshot: snapshot({
          prompts: activePromptRows().filter(
            (row) => row.capability !== "autonomous_sourcing_target_companies",
          ),
        }),
      },
    ],
    [
      "autonomous_sourcing_learning_prompt_not_active",
      {
        snapshot: snapshot({
          prompts: activePromptRows().filter(
            (row) => row.capability !== "autonomous_sourcing_learning",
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
        root: "INSTANTLY_API_KEY=instantly-secret-never-printed\n",
      },
    }).dependencies,
  );
  assert.ok(preview);
  assert.deepEqual(preview.environment.setWhereBlankRequired, [
    { name: "INSTANTLY_API_KEY", source: "root" },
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

test("report-build reads one build and reports a missing one without detail", async () => {
  const run = harness();
  const outcome = await reportBuildTrial(run.dependencies, buildId);
  assert.ok("report" in outcome);
  assert.equal(outcome.report.build.status, "completed");
  assert.equal(run.calls.dispose, 1);
  assert.equal(run.calls.close, 1);
  assert.deepEqual(
    await reportBuildTrial(
      harness({ buildReport: null }).dependencies,
      buildId,
    ),
    { failure: "build_not_found" },
  );
  assert.deepEqual(
    await reportBuildTrial(
      harness({ buildReport: rawBuildReport({ build: undefined }) })
        .dependencies,
      buildId,
    ),
    { failure: "report_failed" },
  );
  assert.deepEqual(
    await reportBuildTrial(
      harness({ topology: "unsafe" }).dependencies,
      buildId,
    ),
    { failure: "topology_unavailable" },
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
      ["seed", "--confirm-reviewed-pro-647", sha],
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
      ["report-build", buildId],
      harness().dependencies,
      write,
      writeError,
    ),
    0,
  );
  assert.equal(JSON.parse(lines.at(-1) ?? "").build.status, "completed");
  assert.equal(
    JSON.stringify(JSON.parse(lines.at(-1) ?? "")).includes(sentinel),
    false,
  );

  assert.equal(
    await runAutonomousSourcingTrialCli(
      ["report-build", buildId],
      harness({ buildReport: null }).dependencies,
      write,
      writeError,
    ),
    1,
  );
  assert.equal(
    errors.at(-1),
    "The autonomous sourcing trial did not complete. Cause: build_not_found.",
  );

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

test("the trial caps are written through the settings door and sit inside its limits", async () => {
  assert.deepEqual(trialPolicyChanges(trialCaps), {
    companies_per_cycle: 2,
    cycle_cap_micro_usd: 3_000_000,
    monthly_role_cap_micro_usd: 5_000_000,
    profiles_per_company: 5,
  });
  assert.deepEqual(
    checkAutonomousSourcingPolicySettings({
      ...autonomousSourcingPolicyDefaults,
      ...trialPolicyChanges(trialCaps),
    }),
    [],
  );
  const source = await readFile(
    new URL("./autonomous-sourcing-trial.ts", import.meta.url),
    "utf8",
  );
  assert.equal(
    source.includes("private.set_autonomous_sourcing_policy("),
    true,
    "the seed calls the operator door",
  );
  assert.equal(
    source.includes("insert into app.autonomous_sourcing_policy_versions"),
    false,
    "and writes no version row of its own",
  );
  assert.match(source, /if \(text\(policy\?\.outcome\) !== "changed"\)/u);
});
