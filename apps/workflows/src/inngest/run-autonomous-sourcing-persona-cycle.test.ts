// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

vi.mock("@provena/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@provena/application")>();
  return {
    ...actual,
    closeAutonomousSourcingFitJudgeStageStep: vi.fn(
      actual.closeAutonomousSourcingFitJudgeStageStep,
    ),
    closeAutonomousSourcingMoveReadStageStep: vi.fn(
      actual.closeAutonomousSourcingMoveReadStageStep,
    ),
    planAutonomousSourcingPersonaCycleStep: vi.fn(
      actual.planAutonomousSourcingPersonaCycleStep,
    ),
    runAutonomousSourcingFitJudgeStep: vi.fn(
      actual.runAutonomousSourcingFitJudgeStep,
    ),
    runAutonomousSourcingMoveReadStep: vi.fn(
      actual.runAutonomousSourcingMoveReadStep,
    ),
    runAutonomousSourcingPersonaCycleSearchRound: vi.fn(
      actual.runAutonomousSourcingPersonaCycleSearchRound,
    ),
    runAutonomousSourcingRolePersonaUpkeep: vi.fn(
      actual.runAutonomousSourcingRolePersonaUpkeep,
    ),
    runAutonomousSourcingStageStep: vi.fn(
      actual.runAutonomousSourcingStageStep,
    ),
    runAutonomousSourcingTargetStep: vi.fn(
      actual.runAutonomousSourcingTargetStep,
    ),
  };
});

import {
  closeAutonomousSourcingFitJudgeStageStep,
  closeAutonomousSourcingMoveReadStageStep,
  planAutonomousSourcingPersonaCycleStep,
  runAutonomousSourcingFitJudgeStep,
  runAutonomousSourcingMoveReadStep,
  runAutonomousSourcingPersonaCycleSearchRound,
  runAutonomousSourcingRolePersonaUpkeep,
  runAutonomousSourcingStageStep,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingClaimedPersonaSearch,
  type AutonomousSourcingFitJudgePort,
  type AutonomousSourcingFitJudgeStepResult,
  type AutonomousSourcingMoveReaderPort,
  type AutonomousSourcingMoveReadStepResult,
  type AutonomousSourcingMoveSignalSource,
  type AutonomousSourcingPersonaCyclePlanStepResult,
  type AutonomousSourcingPersonaCycleSearchRoundResult,
  type AutonomousSourcingStageStepResult,
  type AutonomousSourcingTargetStepResult,
  type SourcingCompanyLookupCompany,
} from "@provena/application";
import {
  FakeCompanyGrowth,
  FakeExaCompanySearch,
  FakeExaPeopleSearch,
  assertNoPersonalData,
} from "@provena/testkit";

import {
  createRunAutonomousSourcingPersonaCycle,
  autonomousSourcingPersonaCycleRequestedEvent,
} from "./run-autonomous-sourcing-persona-cycle";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

const ids = {
  claim: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000902",
  connection: "00000000-0000-4000-8000-000000000907",
  correlation: "00000000-0000-4000-8000-000000000903",
  cycle: "00000000-0000-4000-8000-000000000904",
  outbox: "00000000-0000-4000-8000-000000000905",
  role: "00000000-0000-4000-8000-000000000906",
  search: "00000000-0000-4000-8000-000000000908",
  target: "00000000-0000-4000-8000-000000000911",
} as const;
const leaseEnd = "2026-11-29T12:11:00.000Z";
const secretCompany = "Quillfeather Analytics";
const secretQuery = "Payments Engineer currently at Quillfeather Analytics";

type CallLog = string[];

/** A door the tests script: any answer, since the step under test is what checks its shape. */
const loose = (implementation: unknown) =>
  vi.fn(implementation as (...args: unknown[]) => Promise<unknown>);

/**
 * The doors of the round, each of which records its name, so a test reads the order the stages ran
 * in and how often the round claimed and released.
 */
function database(calls: CallLog, overrides: Record<string, unknown> = {}) {
  const record =
    <Args extends unknown[], Result>(
      name: string,
      implementation: (...args: Args) => Result,
    ) =>
    (...args: Args): Result => {
      calls.push(name);
      return implementation(...args);
    };
  const claimed = (pendingLookups: unknown[] = []) => ({
    claimToken: ids.claim,
    companyId: ids.company,
    cycleId: ids.cycle,
    leaseExpiresAt: leaseEnd,
    outcome: "claimed" as const,
    pendingLookups,
    roleId: ids.role,
  });
  const store = {
    admitAutonomousSourcingStageCrustCall: loose(async () => ({
      nextEligibleAt: null,
      outcome: "admitted" as const,
    })),
    admitExaCompanyLookup: loose(async () => ({
      admissionId: ids.outbox,
      outcome: "admitted" as const,
    })),
    admitExaRequest: loose(async () => ({
      nextEligibleAt: new Date(),
      outcome: "admitted" as const,
    })),
    applyAutonomousSourcingRolePersonaUpkeep: loose(
      record("upkeep", async () => ({
        counts: { exhausted: 0, flagged: 0, retired: 0 },
        decision: "reuse" as const,
        outcome: "applied" as const,
        personaRunId: null,
        reasons: [],
        runOutcome: null,
        upkeepId: ids.outbox,
      })),
    ),
    beginAutonomousSourcingStageLookup: loose(async () => ({
      outcome: "stale" as const,
    })),
    beginAutonomousSourcingTargetLookup: loose(async () => ({
      lookupId: ids.outbox,
      outcome: "admitted" as const,
    })),
    claimAutonomousSourcingPersonaCycle: loose(
      record("claim", async () => claimed()),
    ),
    closeAutonomousSourcingFitJudgeStage: loose(
      record("fit-close", async () => ({
        notReachedCount: 0,
        outcome: "replayed" as const,
      })),
    ),
    claimAutonomousSourcingPersonaCycleStageLookups: loose(
      record("stage-claim", async () => ({
        claimToken: ids.claim,
        leaseExpiresAt: leaseEnd,
        outcome: "claimed" as const,
        pending: [],
      })),
    ),
    claimAutonomousSourcingPersonaSearch: loose(
      record("search-claim", async () => ({ outcome: "done" as const })),
    ),
    deadLetterAutonomousSourcingPersonaCycle: loose(
      record("dead-letter", async () => ({
        outcome: "dead_lettered" as const,
      })),
    ),
    ensureGlobalProviderConnectionId: loose(async () => ids.connection),
    failAutonomousSourcingCycle: loose(async () => ({
      outcome: "failed" as const,
    })),
    finalizeAutonomousSourcingPersonaCycle: loose(
      record("finalize", async () => ({
        counts: {
          dropped: {
            duplicate: 0,
            education: 0,
            employer: 0,
            excludedEmployer: 0,
            experience: 0,
            identityConflict: 0,
            location: 0,
            pastEmployer: 0,
            pipeline: 0,
            quarantined: 0,
            redactedProfile: 0,
            suppressed: 0,
            tenure: 0,
            title: 0,
          },
          personaRun: null,
          personasUsed: 1,
          profilesFound: 0,
          searchesNotSent: 0,
          searchesPlanned: 3,
          searchesSent: 3,
          searchesSkipped: 0,
          stored: 0,
        },
        outcome: "completed" as const,
      })),
    ),
    closeAutonomousSourcingMoveReadStage: loose(
      record("move-close", async () => ({
        outcome: "closed" as const,
        skippedCount: 0,
      })),
    ),
    loadAutonomousSourcingMoveReadStage: loose(
      record("move-load", async () => ({
        outcome: "loaded" as const,
        pending: [],
        promptVersionId: ids.outbox,
        remaining: 0,
      })),
    ),
    loadAutonomousSourcingFitJudgeStage: loose(
      record("fit-load", async () => ({
        candidates: [],
        limit: 200,
        outcome: "loaded" as const,
        pending: [],
        planned: true,
      })),
    ),
    pinAutonomousSourcingFitJudgePrompt: loose(
      record("pin", async () => ({
        outcome: "pinned" as const,
        promptVersionId: ids.outbox,
      })),
    ),
    loadAutonomousSourcingPersonaCycleWriter: loose(
      record("writer-check", async () => ({
        activePersonaCount: 2,
        failureReason: null,
        outcome: "loaded" as const,
        runId: null,
        state: "none" as const,
      })),
    ),
    loadAutonomousSourcingPersonaSearchPlanInputs: loose(
      record("plan-load", async () => ({
        inputs: {
          cycleId: ids.cycle,
          exhaustedFingerprints: [],
          headroom: { cycleMicroUsd: 1_000_000, monthMicroUsd: 1_000_000 },
          limits: {
            marketSearchesPerPersona: 1,
            marketSpendShareMaxPercent: 50,
            searchesMax: 10,
          },
          numResults: 50,
          personas: [],
          reserveMicroUsd: 17_000,
          roleId: ids.role,
        },
        outcome: "loaded" as const,
      })),
    ),
    markAutonomousSourcingPersonaSearchDispatched: loose(
      record("search-mark", async () => ({
        claimToken: ids.claim,
        leaseExpiresAt: leaseEnd,
        numResults: 20,
        outcome: "dispatched" as const,
      })),
    ),
    moveAutonomousSourcingPersonaCycleStage: loose(
      record("move", async (command: { toStatus: string }) => ({
        notReachedCount: 0,
        outcome: "moved" as const,
        status: command.toStatus,
      })),
    ),
    persistAutonomousSourcingPersonaResults: loose(
      record("search-persist", async () => ({
        duplicateCount: 0,
        excludedEmployerCount: 0,
        identityConflictCount: 0,
        outcome: "persisted" as const,
        persistedCount: 0,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: 0,
      })),
    ),
    recordAutonomousSourcingStageFacts: loose(async () => ({
      outcome: "recorded" as const,
    })),
    recordAutonomousSourcingStageLookup: loose(async () => ({
      outcome: "recorded" as const,
    })),
    recordAutonomousSourcingTargetLookup: loose(async () => ({
      outcome: "recorded" as const,
    })),
    recordExaCompanyLookupCooldown: loose(async () => undefined),
    recordExaRateCooldown: loose(async () => undefined),
    releaseAutonomousSourcingCycle: loose(
      record("release", async () => ({ outcome: "released" as const })),
    ),
    saveAutonomousSourcingPersonaSearchPlan: loose(
      record("plan-save", async () => ({
        outcome: "planned" as const,
        summary: {
          exhaustedPersonaIds: [],
          notSentCount: 0,
          plannedCount: 3,
          stopReason: null,
        },
      })),
    ),
    settleAutonomousSourcingPersonaSearch: loose(async () => ({
      outcome: "settled" as const,
    })),
    ...overrides,
  };
  return store as unknown as Parameters<
    typeof createRunAutonomousSourcingPersonaCycle
  >[1] &
    typeof store;
}

function event(data: Record<string, unknown> = {}) {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.cycle,
      roleId: ids.role,
      schemaVersion: 1,
      ...data,
    },
    name: "provena/autonomous-sourcing-persona-cycle.requested.v1",
  };
}

/** A judge no test of the round may reach: the judge stage's own tests hold the calls. */
const fitJudge: AutonomousSourcingFitJudgePort = {
  judge: vi.fn(async () => {
    throw new Error("the round's tests never call the fit judge");
  }),
};

/** A reader and a signal source no test of the round may reach: the willingness step's own tests hold them. */
const moveReader: AutonomousSourcingMoveReaderPort = {
  read: vi.fn(async () => {
    throw new Error("the round's tests never call the willingness reader");
  }),
};
const moveSignals: AutonomousSourcingMoveSignalSource = {
  readAutonomousSourcingMoveSignals: vi.fn(async () => {
    throw new Error("the round's tests never read the market for a person");
  }),
};

const company = (name: string): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name,
  providerCompanyId: "exa-quill",
  website: null,
});

function workflow(
  db: ReturnType<typeof database>,
  options: {
    enabled?: boolean;
    fitJudge?: AutonomousSourcingFitJudgePort;
    lookup?: FakeExaCompanySearch;
    people?: FakeExaPeopleSearch;
    sleeps?: readonly string[];
  } = {},
) {
  const fn = createRunAutonomousSourcingPersonaCycle(
    new Inngest({
      id: "run-autonomous-sourcing-persona-cycle-test",
      isDev: true,
    }),
    db,
    options.lookup ?? new FakeExaCompanySearch(),
    options.people ?? new FakeExaPeopleSearch(),
    new FakeCompanyGrowth(),
    options.enabled ?? true,
    options.fitJudge ?? fitJudge,
    moveReader,
    moveSignals,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step
  // that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: (options.sleeps ?? []).map((id) => ({
      handler: () => undefined,
      id,
    })),
  });
}

const writingSleeps = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `wait-for-persona-writing-${index}`,
  );
const searchWaits = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `wait-for-sourcing-search-${String(index + 1)}`,
  );

const actualApplication = await vi.importActual<
  typeof import("@provena/application")
>("@provena/application");

const targetResult = (
  overrides: Partial<AutonomousSourcingTargetStepResult> = {},
): AutonomousSourcingTargetStepResult => ({
  failureCode: null,
  lookupsSent: 0,
  outcome: "targets_done",
  pending: 0,
  resolved: 0,
  retryAt: null,
  stopReason: null,
  unresolved: 0,
  ...overrides,
});
const stageResult = (
  overrides: Partial<AutonomousSourcingStageStepResult> = {},
): AutonomousSourcingStageStepResult => ({
  found: 0,
  lookupsSent: 0,
  outcome: "stage_done",
  pending: 0,
  retryAt: null,
  stopReason: null,
  ...overrides,
});
const planResult = (
  overrides: Partial<AutonomousSourcingPersonaCyclePlanStepResult> = {},
): AutonomousSourcingPersonaCyclePlanStepResult => ({
  exhaustedPersonaCount: 0,
  notSentCount: 0,
  outcome: "planned",
  plannedCount: 3,
  retryAt: null,
  stopReason: null,
  ...overrides,
});
const fitResult = (
  overrides: Partial<AutonomousSourcingFitJudgeStepResult> = {},
): AutonomousSourcingFitJudgeStepResult => ({
  calls: 0,
  examplesSent: 0,
  examplesUnavailable: 0,
  hidden: 0,
  invalid: 0,
  judged: 0,
  notJudged: 0,
  outcome: "fit_done",
  pending: 0,
  planned: 0,
  queued: 0,
  repairTurns: 0,
  retryAt: null,
  stopReason: null,
  ...overrides,
});
const moveResult = (
  overrides: Partial<AutonomousSourcingMoveReadStepResult> = {},
): AutonomousSourcingMoveReadStepResult => ({
  calls: 0,
  invalid: 0,
  notEnoughData: 0,
  outcome: "moves_done",
  remaining: 0,
  retryAt: null,
  scored: 0,
  skipped: 0,
  stopReason: null,
  ...overrides,
});
const searchResult = (
  overrides: Partial<AutonomousSourcingPersonaCycleSearchRoundResult> = {},
): AutonomousSourcingPersonaCycleSearchRoundResult => ({
  duplicates: 0,
  outcome: "searches_done",
  retryAt: null,
  searched: 0,
  stopReason: null,
  stored: 0,
  suppressed: 0,
  ...overrides,
});

let calls: CallLog;
let db: ReturnType<typeof database>;

beforeEach(() => {
  calls = [];
  db = database(calls);
  logged.length = 0;
  for (const [mocked, actual] of [
    [
      closeAutonomousSourcingFitJudgeStageStep,
      actualApplication.closeAutonomousSourcingFitJudgeStageStep,
    ],
    [
      runAutonomousSourcingFitJudgeStep,
      actualApplication.runAutonomousSourcingFitJudgeStep,
    ],
    [
      closeAutonomousSourcingMoveReadStageStep,
      actualApplication.closeAutonomousSourcingMoveReadStageStep,
    ],
    [
      runAutonomousSourcingMoveReadStep,
      actualApplication.runAutonomousSourcingMoveReadStep,
    ],
    [
      planAutonomousSourcingPersonaCycleStep,
      actualApplication.planAutonomousSourcingPersonaCycleStep,
    ],
    [
      runAutonomousSourcingPersonaCycleSearchRound,
      actualApplication.runAutonomousSourcingPersonaCycleSearchRound,
    ],
    [
      runAutonomousSourcingRolePersonaUpkeep,
      actualApplication.runAutonomousSourcingRolePersonaUpkeep,
    ],
    [
      runAutonomousSourcingStageStep,
      actualApplication.runAutonomousSourcingStageStep,
    ],
    [
      runAutonomousSourcingTargetStep,
      actualApplication.runAutonomousSourcingTargetStep,
    ],
  ] as const) {
    vi.mocked(mocked as (...args: never[]) => unknown).mockReset();
    vi.mocked(mocked as (...args: never[]) => unknown).mockImplementation(
      actual as (...args: never[]) => unknown,
    );
  }
});

const finalizedWith = (stopReason: string | null) =>
  expect(
    db.finalizeAutonomousSourcingPersonaCycle,
  ).toHaveBeenCalledExactlyOnceWith({
    claimToken: ids.claim,
    cycleId: ids.cycle,
    stopReason,
  });

describe("run autonomous sourcing persona cycle workflow", () => {
  it("declares one round per Role, three crash retries and the persona round event", () => {
    const fn = createRunAutonomousSourcingPersonaCycle(
      new Inngest({
        id: "run-autonomous-sourcing-persona-cycle-test",
        isDev: true,
      }),
      db,
      new FakeExaCompanySearch(),
      new FakeExaPeopleSearch(),
      new FakeCompanyGrowth(),
      true,
      fitJudge,
      moveReader,
      moveSignals,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("run-autonomous-sourcing-persona-cycle-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 2 },
      { key: "event.data.roleId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-persona-cycle.requested.v1",
    ]);
    expect(autonomousSourcingPersonaCycleRequestedEvent).toBeDefined();
  });

  it("runs the stages in order, each claiming and releasing once, and closes the round", async () => {
    const result = await workflow(db).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(calls).toEqual([
      // the prompt of the fit judge, pinned before anything is spent
      "pin",
      // the target list, and the stage of its companies
      "claim",
      "release",
      "stage-claim",
      "release",
      // the upkeep, which reused the personas, so the round plans at once
      "upkeep",
      "claim",
      "plan-load",
      "plan-save",
      "move",
      "release",
      // the searches
      "claim",
      "search-claim",
      "release",
      // the employers of the people found and the hand-over
      "stage-claim",
      "release",
      "claim",
      "move",
      "release",
      // the judge stage, with nothing waiting to judge, and its close
      "claim",
      "fit-load",
      "release",
      "claim",
      "fit-close",
      "release",
      // the willingness read, with nothing waiting to read, and its close
      "claim",
      "move-load",
      "release",
      "claim",
      "move-close",
      "release",
      // the close of the round
      "claim",
      "finalize",
    ]);
    expect(db.moveAutonomousSourcingPersonaCycleStage).toHaveBeenNthCalledWith(
      1,
      {
        claimToken: ids.claim,
        cycleId: ids.cycle,
        toStatus: "searching",
      },
    );
    expect(db.moveAutonomousSourcingPersonaCycleStage).toHaveBeenNthCalledWith(
      2,
      {
        claimToken: ids.claim,
        cycleId: ids.cycle,
        toStatus: "judging",
      },
    );
    expect(db.claimAutonomousSourcingPersonaCycle).toHaveBeenLastCalledWith(
      ids.cycle,
      { refreshTargets: false },
    );
    finalizedWith(null);
    expect(db.loadAutonomousSourcingPersonaCycleWriter).not.toHaveBeenCalled();
    expect(result.result).toMatchObject({
      cycleId: ids.cycle,
      outcome: "completed",
      stopReason: null,
    });
  });

  it("does nothing but close the round with the gate off", async () => {
    const lookup = new FakeExaCompanySearch();
    const people = new FakeExaPeopleSearch();
    const result = await workflow(db, {
      enabled: false,
      lookup,
      people,
    }).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(calls).toEqual(["claim", "finalize"]);
    expect(
      db.claimAutonomousSourcingPersonaCycle,
    ).toHaveBeenCalledExactlyOnceWith(ids.cycle, { refreshTargets: false });
    expect(lookup.requests).toEqual([]);
    expect(people.requests).toEqual([]);
    expect(db.applyAutonomousSourcingRolePersonaUpkeep).not.toHaveBeenCalled();
    finalizedWith("not_enabled");
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "not_enabled",
    });
  });

  it("looks a company up once and sends a planned search once", async () => {
    db.claimAutonomousSourcingPersonaCycle
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cycleId: ids.cycle,
        leaseExpiresAt: leaseEnd,
        outcome: "claimed",
        pendingLookups: [
          { queryText: secretCompany, targetCompanyId: ids.target },
        ],
        roleId: ids.role,
      })
      .mockImplementation(async () => ({
        claimToken: ids.claim,
        companyId: ids.company,
        cycleId: ids.cycle,
        leaseExpiresAt: leaseEnd,
        outcome: "claimed",
        pendingLookups: [],
        roleId: ids.role,
      }));
    const claimedSearch: AutonomousSourcingClaimedPersonaSearch = {
      criteria: {
        blockedEmployers: [],
        educationLevel: "none",
        employment: "current",
        experienceYears: { max: null, min: 0 },
        locations: [],
        minTenureMonths: 0,
        pastEmployerProviderIds: [],
        pastEmployersNamed: false,
        sourceCompanies: [],
        titles: ["Payments Engineer"],
      },
      numResults: 20,
      queryText: secretQuery,
      reserveMicroUsd: 17_000,
      scope: "market",
      searchId: ids.search,
      targetCompanyId: null,
    };
    db.claimAutonomousSourcingPersonaSearch
      .mockResolvedValueOnce({ outcome: "claimed", search: claimedSearch })
      .mockResolvedValue({ outcome: "done" });
    const lookup = new FakeExaCompanySearch({
      kind: "ok",
      rows: [company(secretCompany)],
    });
    const people = new FakeExaPeopleSearch();

    const first = await workflow(db, { lookup, people }).execute({
      events: [event()],
    });

    expect(first.error).toBeUndefined();
    expect(lookup.requests.map(({ request }) => request.query)).toEqual([
      secretCompany,
    ]);
    expect(people.requests.map(({ request }) => request.query)).toEqual([
      secretQuery,
    ]);
    expect(db.persistAutonomousSourcingPersonaResults).toHaveBeenCalledTimes(1);

    // Every step of a replay is memoized, so no step body runs and no provider is reached again.
    const replayDb = database([]);
    const replayLookup = new FakeExaCompanySearch();
    const replayPeople = new FakeExaPeopleSearch();
    const stepIds = [
      "read-gate",
      "pin-fit-judge-prompt",
      "build-target-list-0",
      "resolve-target-stage-0",
      "apply-persona-upkeep",
      "plan-persona-searches",
      "run-persona-searches-0",
      "resolve-employer-stage-0",
      "hand-over-to-judging",
      "judge-fit-0",
      "close-fit-judge-stage",
      "read-moves-0",
      "close-move-read-stage",
      "finalize-cycle",
    ];
    const outputs = Object.values(first.state);
    expect(outputs).toHaveLength(stepIds.length);
    const memoized = stepIds.map((id, index) => ({
      handler: () => outputs[index],
      id,
    }));
    const replay = await new InngestTestEngine({
      function: createRunAutonomousSourcingPersonaCycle(
        new Inngest({
          id: "run-autonomous-sourcing-persona-cycle-replay",
          isDev: true,
        }),
        replayDb,
        replayLookup,
        replayPeople,
        new FakeCompanyGrowth(),
        true,
        fitJudge,
        moveReader,
        moveSignals,
      ),
      steps: memoized,
    }).execute({ events: [event()] });
    expect(replay.error).toBeUndefined();
    expect(replayLookup.requests).toEqual([]);
    expect(replayPeople.requests).toEqual([]);
    expect(replayDb.claimAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    expect(
      replayDb.finalizeAutonomousSourcingPersonaCycle,
    ).not.toHaveBeenCalled();
    expect(replay.result).toEqual(first.result);
  });

  describe("the persona upkeep and the writer", () => {
    const writeDecision = (
      outcome: "writing_requested" | "writer_busy" | "replayed",
    ) => ({
      counts: { exhausted: 0, flagged: 0, retired: 1 },
      decision: "write" as const,
      outcome: "applied" as const,
      personaRunId: outcome === "writer_busy" ? null : ids.outbox,
      reasons: ["first" as const],
      runOutcome:
        outcome === "writer_busy" ? ("run_open" as const) : ("queued" as const),
      upkeepId: ids.outbox,
    });
    const writer = (
      state: "none" | "writing" | "completed" | "failed",
      activePersonaCount = 2,
      failureReason: string | null = null,
    ) => ({
      activePersonaCount,
      failureReason,
      outcome: "loaded" as const,
      runId: state === "none" ? null : ids.outbox,
      state,
    });

    it("never polls the writer when the personas were reused", async () => {
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(
        db.loadAutonomousSourcingPersonaCycleWriter,
      ).not.toHaveBeenCalled();
    });

    it.each(["writing_requested", "writer_busy"] as const)(
      "waits for the writer after %s and plans when its run completed",
      async (outcome) => {
        db.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
          writeDecision(outcome),
        );
        db.loadAutonomousSourcingPersonaCycleWriter
          .mockResolvedValueOnce(writer("writing"))
          .mockResolvedValueOnce(writer("completed", 3));
        const result = await workflow(db, {
          sleeps: writingSleeps(2),
        }).execute({ events: [event()] });
        expect(result.error).toBeUndefined();
        expect(
          db.loadAutonomousSourcingPersonaCycleWriter,
        ).toHaveBeenCalledTimes(2);
        expect(calls.indexOf("plan-load")).toBeGreaterThan(
          calls.lastIndexOf("writer-check"),
        );
        finalizedWith(null);
      },
    );

    it("plans after a failed writer run that left personas, and keeps no stop for it", async () => {
      db.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
        writeDecision("writing_requested"),
      );
      db.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("failed", 2, "output_invalid"),
      );
      const result = await workflow(db, { sleeps: writingSleeps(1) }).execute({
        events: [event()],
      });
      expect(result.error).toBeUndefined();
      expect(calls).toContain("plan-load");
      finalizedWith(null);
    });

    it("stops with the writer's reason when it failed and the Role has no persona to search with", async () => {
      db.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
        writeDecision("writing_requested"),
      );
      db.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("failed", 0, "prompt_unavailable"),
      );
      const result = await workflow(db, { sleeps: writingSleeps(1) }).execute({
        events: [event()],
      });
      expect(result.error).toBeUndefined();
      expect(calls).not.toContain("plan-load");
      finalizedWith("persona_prompt_unavailable");
      db.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("failed", 0, "completion_refused"),
      );
      db.finalizeAutonomousSourcingPersonaCycle.mockClear();
      await workflow(db, { sleeps: writingSleeps(1) }).execute({
        events: [event()],
      });
      finalizedWith("persona_agent_unavailable");
    });

    it("ends the paid stages for a writer that failed on a cap, the switch or the Role, and still hands the profiles on", async () => {
      for (const reason of [
        "cycle_cap_reached",
        "monthly_cap_reached",
        "not_enabled",
      ]) {
        const local = database([]);
        local.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
          writeDecision("writing_requested"),
        );
        local.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
          writer("failed", 2, reason),
        );
        const result = await workflow(local, {
          sleeps: writingSleeps(1),
        }).execute({ events: [event()] });
        expect(result.error).toBeUndefined();
        expect(
          local.loadAutonomousSourcingPersonaSearchPlanInputs,
        ).not.toHaveBeenCalled();
        expect(
          local.claimAutonomousSourcingPersonaSearch,
        ).not.toHaveBeenCalled();
        expect(
          local.moveAutonomousSourcingPersonaCycleStage,
        ).toHaveBeenCalledExactlyOnceWith({
          claimToken: ids.claim,
          cycleId: ids.cycle,
          toStatus: "judging",
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).toHaveBeenCalledWith(expect.objectContaining({ stopReason: reason }));
      }
    });

    it("plans with the active personas when the writer is still running after fifteen checks, and stops when there are none", async () => {
      db.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
        writeDecision("writing_requested"),
      );
      db.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("writing", 2),
      );
      const planned = await workflow(db, { sleeps: writingSleeps(15) }).execute(
        {
          events: [event()],
        },
      );
      expect(planned.error).toBeUndefined();
      expect(db.loadAutonomousSourcingPersonaCycleWriter).toHaveBeenCalledTimes(
        15,
      );
      expect(calls).toContain("plan-load");
      finalizedWith(null);

      const none = database([]);
      none.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue(
        writeDecision("writing_requested"),
      );
      none.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("writing", 0),
      );
      await workflow(none, { sleeps: writingSleeps(15) }).execute({
        events: [event()],
      });
      expect(
        none.loadAutonomousSourcingPersonaSearchPlanInputs,
      ).not.toHaveBeenCalled();
      expect(none.finalizeAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
        expect.objectContaining({ stopReason: "persona_budget_exhausted" }),
      );
    });

    it("waits for the writer on a replayed decision to write and plans at once on a replayed reuse", async () => {
      db.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue({
        ...writeDecision("replayed"),
        outcome: "replayed" as const,
      });
      db.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue(
        writer("completed"),
      );
      await workflow(db, { sleeps: writingSleeps(1) }).execute({
        events: [event()],
      });
      expect(db.loadAutonomousSourcingPersonaCycleWriter).toHaveBeenCalledTimes(
        1,
      );

      const reuse = database([]);
      reuse.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue({
        counts: { exhausted: 0, flagged: 0, retired: 0 },
        decision: "reuse" as const,
        outcome: "replayed" as const,
        personaRunId: null,
        reasons: [],
        runOutcome: null,
        upkeepId: ids.outbox,
      });
      await workflow(reuse).execute({ events: [event()] });
      expect(
        reuse.loadAutonomousSourcingPersonaCycleWriter,
      ).not.toHaveBeenCalled();
    });

    it("stops the round when the upkeep finds the switch off or the Role inactive, and skips the hand-over for an inactive Role", async () => {
      for (const [outcome, reason] of [
        ["not_enabled", "not_enabled"],
        ["not_role_personas", "not_enabled"],
        ["role_inactive", "role_inactive"],
      ] as const) {
        const local = database([]);
        local.applyAutonomousSourcingRolePersonaUpkeep.mockResolvedValue({
          outcome: outcome === "not_enabled" ? "applied" : outcome,
        } as never);
        vi.mocked(runAutonomousSourcingRolePersonaUpkeep).mockResolvedValueOnce(
          {
            outcome,
          } as never,
        );
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.error).toBeUndefined();
        expect(
          local.loadAutonomousSourcingPersonaSearchPlanInputs,
        ).not.toHaveBeenCalled();
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).toHaveBeenCalledWith(expect.objectContaining({ stopReason: reason }));
        expect(
          local.moveAutonomousSourcingPersonaCycleStage,
        ).toHaveBeenCalledTimes(reason === "role_inactive" ? 0 : 1);
      }
    });

    it("ends the run without closing a round the upkeep found ended", async () => {
      vi.mocked(runAutonomousSourcingRolePersonaUpkeep).mockResolvedValueOnce({
        outcome: "cycle_ended",
      });
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome: "stale",
        stopReason: null,
      });
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("fails the step for a malformed upkeep request so the retries and the dead letter settle the round", async () => {
      vi.mocked(runAutonomousSourcingRolePersonaUpkeep).mockResolvedValueOnce({
        outcome: "invalid_request",
      });
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_upkeep_invalid",
      });
    });
  });

  describe("a soft stop at each cap", () => {
    it("keeps a provider that is down, and plans and searches with what was looked up", async () => {
      vi.mocked(runAutonomousSourcingTargetStep).mockResolvedValue(
        targetResult({ stopReason: "provider_unavailable" }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(calls).toContain("plan-load");
      finalizedWith("provider_unavailable");
    });

    it("ends a round whose lookups ran out of rounds with lookup_budget_exhausted", async () => {
      vi.mocked(runAutonomousSourcingTargetStep).mockResolvedValue(
        targetResult({ outcome: "targets_yielded", pending: 2 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingTargetStep).toHaveBeenCalledTimes(4);
      finalizedWith("lookup_budget_exhausted");
    });

    it("ends the paid stages at a cap in the target lookups but still hands the profiles on", async () => {
      vi.mocked(runAutonomousSourcingTargetStep).mockResolvedValue(
        targetResult({ stopReason: "monthly_cap_reached" }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingStageStep).not.toHaveBeenCalled();
      expect(
        db.applyAutonomousSourcingRolePersonaUpkeep,
      ).not.toHaveBeenCalled();
      expect(
        db.loadAutonomousSourcingPersonaSearchPlanInputs,
      ).not.toHaveBeenCalled();
      expect(
        db.moveAutonomousSourcingPersonaCycleStage,
      ).toHaveBeenCalledExactlyOnceWith({
        claimToken: ids.claim,
        cycleId: ids.cycle,
        toStatus: "judging",
      });
      finalizedWith("monthly_cap_reached");
    });

    it("keeps a stage stop and a stage budget in the target stage", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockResolvedValueOnce(
        stageResult({ stopReason: "cycle_cap_reached" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(
        db.applyAutonomousSourcingRolePersonaUpkeep,
      ).not.toHaveBeenCalled();
      finalizedWith("cycle_cap_reached");

      calls.length = 0;
      vi.mocked(runAutonomousSourcingStageStep).mockClear();
      const yielding = database(calls);
      vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
        async (_dependencies, command) =>
          command.scope === "targets"
            ? stageResult({ outcome: "stage_yielded", pending: 1 })
            : stageResult(),
      );
      await workflow(yielding).execute({ events: [event()] });
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "targets"),
      ).toHaveLength(4);
      expect(
        yielding.finalizeAutonomousSourcingPersonaCycle,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ stopReason: "lookup_budget_exhausted" }),
      );
    });

    it("keeps a cap the plan stopped at and a plan with no search skips the searches", async () => {
      vi.mocked(planAutonomousSourcingPersonaCycleStep).mockResolvedValue(
        planResult({
          outcome: "nothing_planned",
          plannedCount: 0,
          stopReason: "cycle_cap_reached",
        }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(
        runAutonomousSourcingPersonaCycleSearchRound,
      ).not.toHaveBeenCalled();
      expect(db.claimAutonomousSourcingPersonaSearch).not.toHaveBeenCalled();
      finalizedWith("cycle_cap_reached");
    });

    it("skips the searches for a plan with no search and keeps no stop", async () => {
      vi.mocked(planAutonomousSourcingPersonaCycleStep).mockResolvedValue(
        planResult({ outcome: "nothing_planned", plannedCount: 0 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(
        runAutonomousSourcingPersonaCycleSearchRound,
      ).not.toHaveBeenCalled();
      expect(
        db.moveAutonomousSourcingPersonaCycleStage,
      ).toHaveBeenCalledExactlyOnceWith({
        claimToken: ids.claim,
        cycleId: ids.cycle,
        toStatus: "judging",
      });
      finalizedWith(null);
    });

    it("keeps a search stop and ends the employers' lookups for a hard one", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "monthly_cap_reached" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "employers"),
      ).toHaveLength(0);
      finalizedWith("monthly_cap_reached");

      calls.length = 0;
      db = database(calls);
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "provider_unavailable" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "employers"),
      ).toHaveLength(1);
      finalizedWith("provider_unavailable");
    });

    it("waits five minutes for a normal sourcing search up to twelve times, then stops", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ outcome: "searches_waiting" }),
      );
      const result = await workflow(db, { sleeps: searchWaits(12) }).execute({
        events: [event()],
      });
      expect(result.error).toBeUndefined();
      expect(
        runAutonomousSourcingPersonaCycleSearchRound,
      ).toHaveBeenCalledTimes(13);
      finalizedWith("sourcing_search_active");
    });

    it("sleeps until the shared gate admits a search and runs the next round", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound)
        .mockResolvedValueOnce(
          searchResult({
            outcome: "searches_yielded",
            retryAt: "2026-11-29T12:30:00.000Z",
          }),
        )
        .mockResolvedValue(searchResult());
      const result = await workflow(db, {
        sleeps: ["persona-search-cooldown-0"],
      }).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(
        runAutonomousSourcingPersonaCycleSearchRound,
      ).toHaveBeenCalledTimes(2);
      finalizedWith(null);
    });

    it("ends a round whose searches ran out of rounds with search_budget_exhausted", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ outcome: "searches_yielded" }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(
        runAutonomousSourcingPersonaCycleSearchRound,
      ).toHaveBeenCalledTimes(20);
      finalizedWith("search_budget_exhausted");
    });

    it("keeps a stage stop and a stage budget in the employers' lookups", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
        async (_dependencies, command) =>
          command.scope === "employers"
            ? stageResult({ outcome: "stage_yielded", pending: 1 })
            : stageResult(),
      );
      await workflow(db).execute({ events: [event()] });
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "employers"),
      ).toHaveLength(6);
      finalizedWith("lookup_budget_exhausted");
    });

    it("does not hand an inactive Role's round on", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "role_inactive" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(db.moveAutonomousSourcingPersonaCycleStage).toHaveBeenCalledTimes(
        1,
      );
      expect(db.moveAutonomousSourcingPersonaCycleStage).toHaveBeenCalledWith(
        expect.objectContaining({ toStatus: "searching" }),
      );
      finalizedWith("role_inactive");
    });
  });

  describe("claims and terminal answers", () => {
    it("retries after the lease of a busy claim and reaches no provider", async () => {
      db.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome: "busy",
        retryAt: leaseEnd,
      });
      const lookup = new FakeExaCompanySearch();
      const people = new FakeExaPeopleSearch();
      const result = await workflow(db, { lookup, people }).execute({
        events: [event()],
      });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
      expect(lookup.requests).toEqual([]);
      expect(people.requests).toEqual([]);
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run for a round that is gone or already ended", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        const local = database([]);
        local.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
          outcome,
        });
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.error).toBeUndefined();
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("ends the run for a round a provider's refusal failed", async () => {
      vi.mocked(runAutonomousSourcingTargetStep).mockResolvedValue(
        targetResult({
          failureCode: "provider_credits_exhausted",
          outcome: "cycle_failed",
        }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ outcome: "cycle_failed" });
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run when a later step finds the round stale", async () => {
      vi.mocked(planAutonomousSourcingPersonaCycleStep).mockResolvedValue(
        planResult({ outcome: "stale", plannedCount: 0 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.result).toMatchObject({ outcome: "stale" });
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("retries when the close finds the lease busy", async () => {
      db.finalizeAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome: "completed",
        counts: {} as never,
      });
      db.claimAutonomousSourcingPersonaCycle.mockImplementation(
        async (...args: unknown[]) =>
          (args[1] as { refreshTargets?: boolean } | undefined)
            ?.refreshTargets === false
            ? ({ outcome: "busy", retryAt: leaseEnd } as never)
            : ({
                claimToken: ids.claim,
                companyId: ids.company,
                cycleId: ids.cycle,
                leaseExpiresAt: leaseEnd,
                outcome: "claimed",
                pendingLookups: [],
                roleId: ids.role,
              } as never),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
    });

    it("lets a lapsed lease go on: the claim settled what the dead holder left and the round continues", async () => {
      db.claimAutonomousSourcingPersonaCycle.mockImplementation(
        async () =>
          ({
            claimToken: ids.claim,
            companyId: ids.company,
            cycleId: ids.cycle,
            leaseExpiresAt: leaseEnd,
            outcome: "claimed",
            pendingLookups: [],
            roleId: ids.role,
          }) as never,
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ outcome: "completed" });
    });
  });

  describe("the fit judge stage", () => {
    it("reads the prompt once before anything is spent", async () => {
      await workflow(db).execute({ events: [event()] });
      expect(
        db.pinAutonomousSourcingFitJudgePrompt,
      ).toHaveBeenCalledExactlyOnceWith(ids.cycle);
      expect(calls[0]).toBe("pin");
    });

    it("skips every stage and closes the round when no fit prompt is active", async () => {
      db.pinAutonomousSourcingFitJudgePrompt.mockResolvedValue({
        outcome: "unavailable",
      });
      const lookup = new FakeExaCompanySearch();
      const people = new FakeExaPeopleSearch();
      const result = await workflow(db, { lookup, people }).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(calls).toEqual(["claim", "finalize"]);
      expect(lookup.requests).toEqual([]);
      expect(people.requests).toEqual([]);
      expect(runAutonomousSourcingFitJudgeStep).not.toHaveBeenCalled();
      expect(closeAutonomousSourcingFitJudgeStageStep).not.toHaveBeenCalled();
      finalizedWith("judge_prompt_unavailable");
      expect(result.result).toMatchObject({
        outcome: "completed",
        stopReason: "judge_prompt_unavailable",
      });
    });

    it("does not pin a prompt for a round the gate switched off", async () => {
      await workflow(db, { enabled: false }).execute({ events: [event()] });
      expect(db.pinAutonomousSourcingFitJudgePrompt).not.toHaveBeenCalled();
    });

    it("ends the run for a round the prompt door finds gone or already ended", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        const local = database([]);
        local.pinAutonomousSourcingFitJudgePrompt.mockResolvedValue({
          outcome,
        });
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.error).toBeUndefined();
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.claimAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("judges between the hand-over and the close until the stage is done", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep)
        .mockImplementationOnce(async () => {
          calls.push("judge");
          return fitResult({
            calls: 12,
            judged: 6,
            outcome: "fit_yielded",
            pending: 4,
            planned: 10,
            queued: 2,
          });
        })
        .mockImplementationOnce(async () => {
          calls.push("judge");
          return fitResult({ calls: 8, judged: 4, queued: 1 });
        });
      const result = await workflow(db).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(2);
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledWith(
        { doors: db, judge: fitJudge },
        { cycleId: ids.cycle },
      );
      const handOver = calls.lastIndexOf("move");
      expect(calls.slice(handOver)).toEqual([
        "move",
        "release",
        "judge",
        "judge",
        "claim",
        "fit-close",
        "release",
        "claim",
        "move-load",
        "release",
        "claim",
        "move-close",
        "release",
        "claim",
        "finalize",
      ]);
      expect(
        db.moveAutonomousSourcingPersonaCycleStage,
      ).toHaveBeenLastCalledWith(
        expect.objectContaining({ toStatus: "judging" }),
      );
      finalizedWith(null);
      expect(
        logged
          .filter(
            ({ message }) =>
              message === "autonomous_sourcing_persona_cycle_fit_judge_step",
          )
          .map(({ fields }) => [fields.round, fields.judged, fields.queued]),
      ).toEqual([
        [0, 6, 2],
        [1, 4, 1],
      ]);
    });

    it("retries after the lease when the judge step finds the claim busy", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ outcome: "busy", retryAt: leaseEnd }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
      expect(closeAutonomousSourcingFitJudgeStageStep).not.toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run when the judge step finds the round stale or gone", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
          fitResult({ outcome }),
        );
        const local = database([]);
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("sleeps until a rate-limited judge may be asked again, then goes on", async () => {
      const retryAt = new Date(Date.now() + 30_000).toISOString();
      vi.mocked(runAutonomousSourcingFitJudgeStep)
        .mockResolvedValueOnce(
          fitResult({ outcome: "fit_backoff", pending: 3, retryAt }),
        )
        .mockResolvedValueOnce(fitResult());
      const result = await workflow(db, {
        sleeps: ["fit-judge-backoff-1"],
      }).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(2);
      finalizedWith(null);
    });

    it("ends the stage with the stop reason a judge step gives, and still closes the stage", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ stopReason: "judge_unavailable" }),
      );
      const result = await workflow(db).execute({ events: [event()] });

      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(1);
      expect(closeAutonomousSourcingFitJudgeStageStep).toHaveBeenCalledTimes(1);
      finalizedWith("judge_unavailable");
      expect(result.result).toMatchObject({ stopReason: "judge_unavailable" });
    });

    it("keeps a cap the round stopped at when the judge stops for another reason", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "monthly_cap_reached" }),
      );
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ stopReason: "cycle_cap_reached" }),
      );
      await workflow(db).execute({ events: [event()] });
      finalizedWith("monthly_cap_reached");
    });

    it("still judges the profiles after a soft stop and lets the judge's stop replace it", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "provider_unavailable" }),
      );
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ stopReason: "judge_unavailable" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(1);
      finalizedWith("judge_unavailable");
    });

    it("does not judge or close the stage of an inactive Role's round", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "role_inactive" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(runAutonomousSourcingFitJudgeStep).not.toHaveBeenCalled();
      expect(closeAutonomousSourcingFitJudgeStageStep).not.toHaveBeenCalled();
      expect(runAutonomousSourcingMoveReadStep).not.toHaveBeenCalled();
      expect(closeAutonomousSourcingMoveReadStageStep).not.toHaveBeenCalled();
      finalizedWith("role_inactive");
    });

    it("ends the round after sixty judge rounds with the budget spent", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ outcome: "fit_yielded", pending: 1 }),
      );
      const result = await workflow(db).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(60);
      expect(closeAutonomousSourcingFitJudgeStageStep).toHaveBeenCalledTimes(1);
      finalizedWith("judge_budget_exhausted");
    });

    it("retries when the close finds the lease busy", async () => {
      vi.mocked(closeAutonomousSourcingFitJudgeStageStep).mockResolvedValue({
        outcome: "busy",
        retryAt: leaseEnd,
      });
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run when the close finds the round stale or gone", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        vi.mocked(closeAutonomousSourcingFitJudgeStageStep).mockResolvedValue({
          outcome,
        });
        const local = database([]);
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("replays without a second judge call", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ judged: 2, queued: 1 }),
      );
      const first = await workflow(db).execute({ events: [event()] });
      expect(runAutonomousSourcingFitJudgeStep).toHaveBeenCalledTimes(1);

      vi.mocked(runAutonomousSourcingFitJudgeStep).mockClear();
      const stepIds = [
        "read-gate",
        "pin-fit-judge-prompt",
        "build-target-list-0",
        "resolve-target-stage-0",
        "apply-persona-upkeep",
        "plan-persona-searches",
        "run-persona-searches-0",
        "resolve-employer-stage-0",
        "hand-over-to-judging",
        "judge-fit-0",
        "close-fit-judge-stage",
        "read-moves-0",
        "close-move-read-stage",
        "finalize-cycle",
      ];
      const outputs = Object.values(first.state);
      expect(outputs).toHaveLength(stepIds.length);
      const replay = await new InngestTestEngine({
        function: createRunAutonomousSourcingPersonaCycle(
          new Inngest({
            id: "run-autonomous-sourcing-persona-cycle-fit-replay",
            isDev: true,
          }),
          database([]),
          new FakeExaCompanySearch(),
          new FakeExaPeopleSearch(),
          new FakeCompanyGrowth(),
          true,
          fitJudge,
          moveReader,
          moveSignals,
        ),
        steps: stepIds.map((id, index) => ({
          handler: () => outputs[index],
          id,
        })),
      }).execute({ events: [event()] });
      expect(replay.error).toBeUndefined();
      expect(runAutonomousSourcingFitJudgeStep).not.toHaveBeenCalled();
      expect(replay.result).toEqual(first.result);
    });

    it("carries counts and codes only through the steps and the logs", async () => {
      vi.mocked(runAutonomousSourcingFitJudgeStep).mockResolvedValue(
        fitResult({ calls: 2, hidden: 1, judged: 2, queued: 1 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      const surfaces = JSON.stringify([result.state, result.result, logged]);
      expect(surfaces).not.toContain(ids.claim);
      assertNoPersonalData(
        "fit judge round durable state",
        Object.values(result.state),
      );
      assertNoPersonalData("fit judge round log records", logged);
      expect(
        logged.every(({ message }) =>
          message.startsWith("autonomous_sourcing_persona_cycle_"),
        ),
      ).toBe(true);
    });
  });

  describe("the willingness stage", () => {
    it("reads between the fit stage's close and the round's close, until the stage is done", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep)
        .mockImplementationOnce(async () => {
          calls.push("moves");
          return moveResult({
            calls: 8,
            outcome: "moves_yielded",
            remaining: 3,
            scored: 6,
          });
        })
        .mockImplementationOnce(async () => {
          calls.push("moves");
          return moveResult({
            calls: 4,
            invalid: 1,
            notEnoughData: 2,
            scored: 1,
          });
        });
      const result = await workflow(db).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledTimes(2);
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledWith(
        { doors: db, reader: moveReader, signals: moveSignals },
        { cycleId: ids.cycle },
      );
      expect(calls.slice(calls.lastIndexOf("fit-close"))).toEqual([
        "fit-close",
        "release",
        "moves",
        "moves",
        "claim",
        "move-close",
        "release",
        "claim",
        "finalize",
      ]);
      expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledWith(
        db,
        { cycleId: ids.cycle, skipReason: null },
      );
      finalizedWith(null);
      expect(
        logged
          .filter(
            ({ message }) =>
              message === "autonomous_sourcing_persona_cycle_move_read_step",
          )
          .map(({ fields }) => [fields.round, fields.scored, fields.remaining]),
      ).toEqual([
        [0, 6, 3],
        [1, 1, 0],
      ]);
    });

    it("still reads when the round stopped at a cap, and never changes the round's stop reason", async () => {
      vi.mocked(runAutonomousSourcingPersonaCycleSearchRound).mockResolvedValue(
        searchResult({ stopReason: "cycle_cap_reached" }),
      );
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ stopReason: "monthly_cap_reached" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledTimes(1);
      expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledWith(
        db,
        { cycleId: ids.cycle, skipReason: "monthly_cap_reached" },
      );
      finalizedWith("cycle_cap_reached");
    });

    it("hands each reason a step stops for to the close and keeps no stop for the round", async () => {
      for (const stopReason of [
        "cycle_cap_reached",
        "monthly_cap_reached",
        "prompt_unavailable",
        "reader_unavailable",
        "role_inactive",
      ] as const) {
        vi.mocked(closeAutonomousSourcingMoveReadStageStep).mockClear();
        vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
          moveResult({ remaining: 2, stopReason }),
        );
        const local = database([]);
        await workflow(local).execute({ events: [event()] });
        expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledWith(
          local,
          { cycleId: ids.cycle, skipReason: stopReason },
        );
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).toHaveBeenCalledWith(expect.objectContaining({ stopReason: null }));
      }
    });

    it("closes with no reason when the policy switched the read off, since the close writes no row then", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ stopReason: "disabled" }),
      );
      await workflow(db).execute({ events: [event()] });
      expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledWith(
        db,
        { cycleId: ids.cycle, skipReason: null },
      );
    });

    it("retries after the lease when the step finds the claim busy and reaches no reader", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ outcome: "busy", retryAt: leaseEnd }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
      expect(moveReader.read).not.toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run when the step finds the round stale or gone", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
          moveResult({ outcome }),
        );
        const local = database([]);
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("sleeps until a rate-limited reader may be asked again, then goes on", async () => {
      const retryAt = "2026-11-29T12:00:30.000Z";
      vi.mocked(runAutonomousSourcingMoveReadStep)
        .mockResolvedValueOnce(
          moveResult({ outcome: "moves_backoff", remaining: 3, retryAt }),
        )
        .mockResolvedValueOnce(moveResult());
      const result = await workflow(db, {
        sleeps: ["move-read-backoff-1"],
      }).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledTimes(2);
      finalizedWith(null);
    });

    it("closes with budget_exhausted after thirty rounds with results left", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ outcome: "moves_yielded", remaining: 1 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledTimes(30);
      expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledWith(
        db,
        { cycleId: ids.cycle, skipReason: "budget_exhausted" },
      );
      finalizedWith(null);
    });

    it("retries when the close finds the lease busy", async () => {
      vi.mocked(closeAutonomousSourcingMoveReadStageStep).mockResolvedValue({
        outcome: "busy",
        retryAt: leaseEnd,
      });
      const result = await workflow(db).execute({ events: [event()] });
      expect(result.error).toMatchObject({
        message: "autonomous_sourcing_persona_cycle_claim_busy",
      });
      expect(db.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    });

    it("ends the run when the close finds the round stale or gone", async () => {
      for (const outcome of ["stale", "not_found"] as const) {
        vi.mocked(closeAutonomousSourcingMoveReadStageStep).mockResolvedValue({
          outcome,
        });
        const local = database([]);
        const result = await workflow(local).execute({ events: [event()] });
        expect(result.result).toEqual({
          cycleId: ids.cycle,
          outcome,
          stopReason: null,
        });
        expect(
          local.finalizeAutonomousSourcingPersonaCycle,
        ).not.toHaveBeenCalled();
      }
    });

    it("replays without a second read or close", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ calls: 3, scored: 2 }),
      );
      const first = await workflow(db).execute({ events: [event()] });
      expect(runAutonomousSourcingMoveReadStep).toHaveBeenCalledTimes(1);
      expect(closeAutonomousSourcingMoveReadStageStep).toHaveBeenCalledTimes(1);

      vi.mocked(runAutonomousSourcingMoveReadStep).mockClear();
      vi.mocked(closeAutonomousSourcingMoveReadStageStep).mockClear();
      const stepIds = [
        "read-gate",
        "pin-fit-judge-prompt",
        "build-target-list-0",
        "resolve-target-stage-0",
        "apply-persona-upkeep",
        "plan-persona-searches",
        "run-persona-searches-0",
        "resolve-employer-stage-0",
        "hand-over-to-judging",
        "judge-fit-0",
        "close-fit-judge-stage",
        "read-moves-0",
        "close-move-read-stage",
        "finalize-cycle",
      ];
      const outputs = Object.values(first.state);
      expect(outputs).toHaveLength(stepIds.length);
      const replayDb = database([]);
      const replay = await new InngestTestEngine({
        function: createRunAutonomousSourcingPersonaCycle(
          new Inngest({
            id: "run-autonomous-sourcing-persona-cycle-move-replay",
            isDev: true,
          }),
          replayDb,
          new FakeExaCompanySearch(),
          new FakeExaPeopleSearch(),
          new FakeCompanyGrowth(),
          true,
          fitJudge,
          moveReader,
          moveSignals,
        ),
        steps: stepIds.map((id, index) => ({
          handler: () => outputs[index],
          id,
        })),
      }).execute({ events: [event()] });
      expect(replay.error).toBeUndefined();
      expect(runAutonomousSourcingMoveReadStep).not.toHaveBeenCalled();
      expect(closeAutonomousSourcingMoveReadStageStep).not.toHaveBeenCalled();
      expect(moveReader.read).not.toHaveBeenCalled();
      expect(replay.result).toEqual(first.result);
    });

    it("carries counts and codes only through the steps and the logs", async () => {
      vi.mocked(runAutonomousSourcingMoveReadStep).mockResolvedValue(
        moveResult({ calls: 4, invalid: 1, notEnoughData: 1, scored: 2 }),
      );
      const result = await workflow(db).execute({ events: [event()] });
      const surfaces = JSON.stringify([result.state, result.result, logged]);
      expect(surfaces).not.toContain(ids.claim);
      assertNoPersonalData(
        "willingness round durable state",
        Object.values(result.state),
      );
      assertNoPersonalData("willingness round log records", logged);
      expect(
        logged
          .filter(({ message }) => message.includes("move_read"))
          .every(({ fields }) =>
            Object.values(fields).every(
              (value) =>
                value === null ||
                typeof value === "number" ||
                typeof value === "string",
            ),
          ),
      ).toBe(true);
    });
  });

  describe("the dead letter", () => {
    const original = event().data;
    const failureOf = (
      lookup: (attempt: number) => Promise<unknown>,
    ): Promise<unknown> =>
      settleAutonomousSourcingCycleFailure(
        lookup as never,
        vi.fn(async () => undefined),
      );

    it("dead-letters the round through the shared failure settlement, waiting out a busy lease", async () => {
      db.deadLetterAutonomousSourcingPersonaCycle
        .mockResolvedValueOnce({ outcome: "busy", retryAt: leaseEnd })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const sleepUntil = vi.fn(async () => undefined);
      const { deadLetterAutonomousSourcingPersonaCycle } = actualApplication;
      const settled = await settleAutonomousSourcingCycleFailure((attempt) => {
        expect(attempt).toBeLessThan(2);
        return deadLetterAutonomousSourcingPersonaCycle(db, original);
      }, sleepUntil);
      expect(settled).toEqual({ outcome: "dead_lettered" });
      expect(sleepUntil).toHaveBeenCalledTimes(1);
      expect(db.deadLetterAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
        ids.cycle,
      );
      await expect(
        failureOf(async () => ({ outcome: "replayed" })),
      ).resolves.toEqual({
        outcome: "replayed",
      });
    });

    it("registers the failure handler with the step ids of the round", () => {
      const fn = createRunAutonomousSourcingPersonaCycle(
        new Inngest({
          id: "run-autonomous-sourcing-persona-cycle-test",
          isDev: true,
        }),
        db,
        new FakeExaCompanySearch(),
        new FakeExaPeopleSearch(),
        new FakeCompanyGrowth(),
        true,
        fitJudge,
        moveReader,
        moveSignals,
      );
      const options = (fn as unknown as { opts: { onFailure: unknown } }).opts;
      expect(typeof options.onFailure).toBe("function");
    });
  });

  describe("the two round functions never share a cycle", () => {
    it("claims, closes and dead-letters a persona round only through the persona doors", async () => {
      const refused = vi.fn(async () => {
        throw new Error("a per-company door was called for a persona round");
      });
      const local = database([], {
        claimAutonomousSourcingCycle: refused,
        claimAutonomousSourcingStageLookups: refused,
        deadLetterAutonomousSourcingCycle: refused,
        finalizeAutonomousSourcingCycle: refused,
      });
      const result = await workflow(local).execute({ events: [event()] });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ outcome: "completed" });
      expect(local.claimAutonomousSourcingPersonaCycle).toHaveBeenCalled();
      expect(
        local.claimAutonomousSourcingPersonaCycleStageLookups,
      ).toHaveBeenCalled();
      expect(local.finalizeAutonomousSourcingPersonaCycle).toHaveBeenCalled();
      await actualApplication.deadLetterAutonomousSourcingPersonaCycle(
        local,
        event().data,
      );
      expect(local.deadLetterAutonomousSourcingPersonaCycle).toHaveBeenCalled();
      expect(refused).not.toHaveBeenCalled();
    });

    it("reads a per-company cycle's envelope as not a persona round's", async () => {
      const local = database([]);
      expect(
        await actualApplication.deadLetterAutonomousSourcingPersonaCycle(
          local,
          {
            ...event().data,
            recordId: "not-a-uuid",
          },
        ),
      ).toEqual({ outcome: "not_found" });
      expect(
        local.deadLetterAutonomousSourcingPersonaCycle,
      ).not.toHaveBeenCalled();
    });
  });

  describe("what leaves a step", () => {
    it("carries identifiers, codes and counts only", async () => {
      db.claimAutonomousSourcingPersonaCycle.mockResolvedValueOnce({
        claimToken: ids.claim,
        companyId: ids.company,
        cycleId: ids.cycle,
        leaseExpiresAt: leaseEnd,
        outcome: "claimed",
        pendingLookups: [
          { queryText: secretCompany, targetCompanyId: ids.target },
        ],
        roleId: ids.role,
      });
      db.claimAutonomousSourcingPersonaSearch
        .mockResolvedValueOnce({
          outcome: "claimed",
          search: {
            criteria: {
              blockedEmployers: [],
              educationLevel: "none",
              employment: "current",
              experienceYears: { max: null, min: 0 },
              locations: [],
              minTenureMonths: 0,
              pastEmployerProviderIds: [],
              pastEmployersNamed: false,
              sourceCompanies: [],
              titles: ["Payments Engineer"],
            },
            numResults: 20,
            queryText: secretQuery,
            reserveMicroUsd: 17_000,
            scope: "market",
            searchId: ids.search,
            targetCompanyId: null,
          },
        })
        .mockResolvedValue({ outcome: "done" });
      const result = await workflow(db, {
        lookup: new FakeExaCompanySearch({
          kind: "ok",
          rows: [company(secretCompany)],
        }),
      }).execute({ events: [event()] });
      expect(result.error).toBeUndefined();

      const surfaces = JSON.stringify([result.state, result.result, logged]);
      expect(surfaces).not.toContain(secretCompany);
      expect(surfaces).not.toContain(secretQuery);
      expect(surfaces).not.toContain(ids.claim);
      assertNoPersonalData(
        "persona round durable state",
        Object.values(result.state),
      );
      assertNoPersonalData("persona round log records", logged);
      expect(
        logged.every(({ message }) =>
          message.startsWith("autonomous_sourcing_persona_cycle_"),
        ),
      ).toBe(true);
    });
  });
});
