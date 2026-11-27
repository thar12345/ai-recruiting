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
    runAutonomousSourcingJudgementStep: vi.fn(
      actual.runAutonomousSourcingJudgementStep,
    ),
    runAutonomousSourcingPersonaStep: vi.fn(
      actual.runAutonomousSourcingPersonaStep,
    ),
    runAutonomousSourcingSearchStep: vi.fn(
      actual.runAutonomousSourcingSearchStep,
    ),
    runAutonomousSourcingStageStep: vi.fn(
      actual.runAutonomousSourcingStageStep,
    ),
  };
});

import {
  runAutonomousSourcingJudgementStep,
  runAutonomousSourcingPersonaStep,
  runAutonomousSourcingSearchStep,
  runAutonomousSourcingStageStep,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingJudgementStepResult,
  type AutonomousSourcingJudgementWorkerPort,
  type AutonomousSourcingPendingSearch,
  type AutonomousSourcingPersonaWorkerPort,
  type AutonomousSourcingPersonaStepResult,
  type AutonomousSourcingSearchWorkerPort,
  type AutonomousSourcingStageStepResult,
  type AutonomousSourcingStageWorkerPort,
  type BeginAutonomousSourcingPersonaPortResult,
  type ClaimAutonomousSourcingCyclePortResult,
  type ClaimAutonomousSourcingJudgementStagePortResult,
  type ClaimAutonomousSourcingPersonaStagePortResult,
  type ClaimAutonomousSourcingSearchStagePortResult,
  type SourcingChatExaAdmission,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingExaRunScanStore,
} from "@provena/application";
import {
  assertNoPersonalData,
  FakeAutonomousSourcingPersonaAgent,
  FakeAutonomousSourcingProfileJudge,
  FakeCompanyGrowth,
  FakeExaCompanySearch,
  FakeExaPeopleSearch,
  type AutonomousSourcingPersonaAgentFakeScenario,
} from "@provena/testkit";

import {
  createRunAutonomousSourcingCycle,
  settleAutonomousSourcingCycleFailure,
} from "./run-autonomous-sourcing-cycle";

const ids = {
  claim: "00000000-0000-4000-8000-000000000801",
  company: "00000000-0000-4000-8000-000000000802",
  connection: "00000000-0000-4000-8000-000000000807",
  correlation: "00000000-0000-4000-8000-000000000803",
  cycle: "00000000-0000-4000-8000-000000000804",
  outbox: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000806",
  targetOne: "00000000-0000-4000-8000-000000000811",
  targetTwo: "00000000-0000-4000-8000-000000000812",
} as const;

const secretCompany = "Quillfeather Analytics";

type Store = AutonomousSourcingCycleWorkerPort &
  AutonomousSourcingPersonaWorkerPort &
  AutonomousSourcingSearchWorkerPort &
  AutonomousSourcingJudgementWorkerPort &
  AutonomousSourcingStageWorkerPort &
  SourcingChatExaAdmission &
  Pick<
    SourcingExaRunScanStore,
    | "admitExaRequest"
    | "ensureGlobalProviderConnectionId"
    | "recordExaRateCooldown"
  >;

const personaTargets = [
  "00000000-0000-4000-8000-000000000821",
  "00000000-0000-4000-8000-000000000822",
] as const;

const personaClaim = (
  count = 0,
): ClaimAutonomousSourcingPersonaStagePortResult => ({
  claimToken: ids.claim,
  cycleId: ids.cycle,
  leaseExpiresAt: "2026-11-19T12:11:00.000Z",
  outcome: "claimed",
  pending: personaTargets.slice(0, count).map((targetCompanyId, index) => ({
    attemptCount: 0,
    cyclePersonaId: `00000000-0000-4000-8000-00000000083${index}`,
    targetCompanyId,
  })),
});

const admittedPersona = (
  index: number,
): Extract<
  BeginAutonomousSourcingPersonaPortResult,
  { outcome: "admitted" }
> => ({
  aiRunId: `00000000-0000-4000-8000-00000000084${index}`,
  attemptNumber: 1,
  input: {
    feedback: { learnings: [], previousPersona: null, rejectClusters: [] },
    roleBrain: {
      locationRule: [],
      mustHave: [],
      seniority: [],
      targetBackground: [],
    },
    roleTitle: "Synthetic Role",
    targetCompany: { domain: null, name: "Northwind Synthetic" },
  },
  jsonSchema: { type: "object" },
  model: "gpt-5.6-luna",
  outcome: "admitted",
  promptTemplate: "Write one persona.",
  promptVersionId: ids.outbox,
  reasoningEffort: "low",
  seniorityBand: null,
  target: {
    providerCompanyId: `exa-${index}`,
    sourceGroup: "mentioned",
    targetCompanyId: personaTargets[index]!,
  },
});

const yieldedStep: AutonomousSourcingPersonaStepResult = {
  attempts: 0,
  drafted: 0,
  outcome: "personas_yielded",
  pending: 2,
  retryAt: null,
  skipped: 0,
  stopReason: null,
};

const claimed = (
  names: readonly string[] = [secretCompany, "Northwind Synthetic"],
): ClaimAutonomousSourcingCyclePortResult => ({
  claimToken: ids.claim,
  companyId: ids.company,
  cycleId: ids.cycle,
  leaseExpiresAt: "2026-11-19T12:11:00.000Z",
  outcome: "claimed",
  pendingLookups: names.map((queryText, index) => ({
    queryText,
    targetCompanyId: index === 0 ? ids.targetOne : ids.targetTwo,
  })),
  roleId: ids.role,
});

const judgementClaim = (
  pending: ClaimAutonomousSourcingJudgementStagePortResult extends infer T
    ? T extends { outcome: "claimed"; pending: infer P }
      ? P
      : never
    : never = [],
): ClaimAutonomousSourcingJudgementStagePortResult => ({
  claimToken: ids.claim,
  leaseExpiresAt: "2026-11-19T12:11:00.000Z",
  outcome: "claimed",
  pending,
});

const searchClaim = (
  pending: readonly AutonomousSourcingPendingSearch[] = [],
): ClaimAutonomousSourcingSearchStagePortResult => ({
  claimToken: ids.claim,
  leaseExpiresAt: "2026-11-19T12:11:00.000Z",
  outcome: "claimed",
  pending,
});

const pendingSearch = (index: number): AutonomousSourcingPendingSearch => ({
  companyDomain: "northwind.example",
  companyName: "Northwind Synthetic",
  numResults: 12,
  persona: {
    company: {
      providerCompanyId: `exa-${String(index)}`,
      targetCompanyId: personaTargets[index]!,
    },
    education: null,
    employment: "current",
    experienceYears: { max: null, min: 0 },
    locations: [],
    minTenureMonths: 0,
    rationale: "Synthetic persona rationale.",
    schemaVersion: 1,
    sourceGroup: "mentioned",
    titles: ["Staff Engineer"],
  },
  personaVersionId: ids.outbox,
  providerCompanyId: `exa-${String(index)}`,
  searchId: `00000000-0000-4000-8000-00000000085${String(index)}`,
  targetCompanyId: personaTargets[index]!,
});

function database(overrides: Partial<Store> = {}): Store {
  return {
    admitAutonomousSourcingStageCrustCall: vi
      .fn<Store["admitAutonomousSourcingStageCrustCall"]>()
      .mockResolvedValue({ outcome: "admitted" }),
    beginAutonomousSourcingStageLookup: vi
      .fn<Store["beginAutonomousSourcingStageLookup"]>()
      .mockResolvedValue({ outcome: "stale" }),
    beginClientCompanyStageLookup: vi
      .fn<Store["beginClientCompanyStageLookup"]>()
      .mockResolvedValue({ outcome: "not_needed" }),
    claimAutonomousSourcingStageLookups: vi
      .fn<Store["claimAutonomousSourcingStageLookups"]>()
      .mockResolvedValue({
        claimToken: ids.claim,
        leaseExpiresAt: "2026-11-19T12:11:00.000Z",
        outcome: "claimed",
        pending: [],
      }),
    recordAutonomousSourcingStageFacts: vi
      .fn<Store["recordAutonomousSourcingStageFacts"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    recordAutonomousSourcingStageLookup: vi
      .fn<Store["recordAutonomousSourcingStageLookup"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    beginAutonomousSourcingJudgementBatch: vi
      .fn<Store["beginAutonomousSourcingJudgementBatch"]>()
      .mockResolvedValue({ outcome: "stale" }),
    claimAutonomousSourcingJudgementStage: vi
      .fn<Store["claimAutonomousSourcingJudgementStage"]>()
      .mockResolvedValue(judgementClaim()),
    pinAutonomousSourcingJudgementPrompt: vi
      .fn<Store["pinAutonomousSourcingJudgementPrompt"]>()
      .mockResolvedValue({ outcome: "pinned", promptVersionId: ids.outbox }),
    settleAutonomousSourcingJudgementBatch: vi
      .fn<Store["settleAutonomousSourcingJudgementBatch"]>()
      .mockResolvedValue({ outcome: "stale" }),
    admitExaRequest: vi
      .fn<Store["admitExaRequest"]>()
      .mockResolvedValue({ nextEligibleAt: new Date(), outcome: "admitted" }),
    claimAutonomousSourcingSearch: vi
      .fn<Store["claimAutonomousSourcingSearch"]>()
      .mockResolvedValue({
        numResults: 12,
        outcome: "claimed",
        reserveMicroUsd: 9_000,
      }),
    claimAutonomousSourcingSearchStage: vi
      .fn<Store["claimAutonomousSourcingSearchStage"]>()
      .mockResolvedValue(searchClaim()),
    ensureGlobalProviderConnectionId: vi
      .fn<Store["ensureGlobalProviderConnectionId"]>()
      .mockResolvedValue(ids.connection),
    markAutonomousSourcingSearchDispatched: vi
      .fn<Store["markAutonomousSourcingSearchDispatched"]>()
      .mockResolvedValue({ outcome: "dispatched" }),
    persistAutonomousSourcingResults: vi
      .fn<Store["persistAutonomousSourcingResults"]>()
      .mockResolvedValue({
        duplicateCount: 0,
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 0,
        pipelineCount: 0,
        redactedProfileCount: 0,
        suppressedCount: 0,
      }),
    recordExaRateCooldown: vi
      .fn<Store["recordExaRateCooldown"]>()
      .mockResolvedValue(undefined),
    settleAutonomousSourcingSearch: vi
      .fn<Store["settleAutonomousSourcingSearch"]>()
      .mockResolvedValue({ outcome: "settled" }),
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    beginAutonomousSourcingPersona: vi
      .fn<Store["beginAutonomousSourcingPersona"]>()
      .mockResolvedValue({ outcome: "stale" }),
    beginAutonomousSourcingTargetLookup: vi
      .fn<Store["beginAutonomousSourcingTargetLookup"]>()
      .mockResolvedValue({ lookupId: ids.outbox, outcome: "admitted" }),
    checkAutonomousSourcingPersonaPrompt: vi
      .fn<Store["checkAutonomousSourcingPersonaPrompt"]>()
      .mockResolvedValue({
        outcome: "available",
        promptVersionId: ids.outbox,
      }),
    claimAutonomousSourcingCycle: vi
      .fn<Store["claimAutonomousSourcingCycle"]>()
      .mockResolvedValue(claimed()),
    claimAutonomousSourcingPersonaStage: vi
      .fn<Store["claimAutonomousSourcingPersonaStage"]>()
      .mockResolvedValue(personaClaim()),
    completeAutonomousSourcingPersona: vi
      .fn<Store["completeAutonomousSourcingPersona"]>()
      .mockResolvedValue({
        outcome: "recorded",
        personaVersionId: ids.outbox,
        rowStatus: "ready",
        versionNumber: 1,
      }),
    deadLetterAutonomousSourcingCycle: vi
      .fn<Store["deadLetterAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failAutonomousSourcingCycle: vi
      .fn<Store["failAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "failed" }),
    finalizeAutonomousSourcingCycle: vi
      .fn<Store["finalizeAutonomousSourcingCycle"]>()
      .mockResolvedValue({
        outcome: "completed",
        pendingCount: 0,
        resolvedCount: 1,
        targetsCount: 2,
        unresolvedCount: 1,
      }),
    recordAutonomousSourcingTargetLookup: vi
      .fn<Store["recordAutonomousSourcingTargetLookup"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    releaseAutonomousSourcingCycle: vi
      .fn<Store["releaseAutonomousSourcingCycle"]>()
      .mockResolvedValue({ outcome: "released" }),
    ...overrides,
  };
}

function event() {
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
    },
    name: "provena/autonomous-sourcing-cycle.requested.v1",
  };
}

const company = (
  name: string,
  providerCompanyId: string,
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name,
  providerCompanyId,
  website: null,
});

function workflow(
  db: Store,
  lookup: FakeExaCompanySearch,
  agent = new FakeAutonomousSourcingPersonaAgent(),
  people = new FakeExaPeopleSearch(),
  sleeps: readonly string[] = [],
  judge = new FakeAutonomousSourcingProfileJudge(),
  growth = new FakeCompanyGrowth(),
) {
  const fn = createRunAutonomousSourcingCycle(
    new Inngest({ id: "run-autonomous-sourcing-cycle-test", isDev: true }),
    db,
    lookup,
    agent,
    people,
    judge,
    growth,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches
  // is mocked as a step that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
}

const waitSteps = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `wait-for-sourcing-search-${String(index + 1)}`,
  );

const fakeLookup = () =>
  new FakeExaCompanySearch({
    kind: "ok",
    rows: [
      company(secretCompany, "exa-quill"),
      company("Northwind Synthetic", "exa-northwind"),
    ],
  });

let db: Store;

const actualApplication = await vi.importActual<
  typeof import("@provena/application")
>("@provena/application");

beforeEach(() => {
  db = database();
  logged.length = 0;
  // A test that scripts the persona step must not leak into the next one.
  vi.mocked(runAutonomousSourcingPersonaStep).mockReset();
  vi.mocked(runAutonomousSourcingPersonaStep).mockImplementation(
    actualApplication.runAutonomousSourcingPersonaStep,
  );
  vi.mocked(runAutonomousSourcingSearchStep).mockReset();
  vi.mocked(runAutonomousSourcingSearchStep).mockImplementation(
    actualApplication.runAutonomousSourcingSearchStep,
  );
  vi.mocked(runAutonomousSourcingJudgementStep).mockReset();
  vi.mocked(runAutonomousSourcingJudgementStep).mockImplementation(
    actualApplication.runAutonomousSourcingJudgementStep,
  );
  vi.mocked(runAutonomousSourcingStageStep).mockReset();
  vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
    actualApplication.runAutonomousSourcingStageStep,
  );
});

describe("run autonomous sourcing cycle workflow", () => {
  it("declares one cycle per Role, three crash retries and the cycle event", () => {
    const fn = createRunAutonomousSourcingCycle(
      new Inngest({ id: "run-autonomous-sourcing-cycle-test", isDev: true }),
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      new FakeExaPeopleSearch(),
      new FakeAutonomousSourcingProfileJudge(),
      new FakeCompanyGrowth(),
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

    expect(options.id).toBe("run-autonomous-sourcing-cycle-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 2 },
      { key: "event.data.roleId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-cycle.requested.v1",
    ]);
  });

  it("looks each company up once, releases, then claims again to finalize", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests.map(({ request }) => request.query)).toEqual([
      secretCompany,
      "Northwind Synthetic",
    ]);
    expect(db.recordAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(2);
    // The target, target stage, persona, search, employer stage and judge rounds each
    // claim and release the cycle.
    expect(db.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(6);
    expect(db.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
    });
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(2);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: null,
    });
    expect(result.result).toEqual({
      cycleId: ids.cycle,
      outcome: "completed",
      pendingCount: 0,
      resolvedCount: 1,
      stopReason: null,
      targetsCount: 2,
      unresolvedCount: 1,
    });
  });

  describe("stage lookups", () => {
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

    it("looks up the targets before the personas and the employers before the judge", async () => {
      vi.mocked(db.claimAutonomousSourcingCycle)
        .mockResolvedValueOnce(claimed())
        .mockResolvedValueOnce(claimed([]));
      const growth = new FakeCompanyGrowth();

      const result = await workflow(
        db,
        fakeLookup(),
        new FakeAutonomousSourcingPersonaAgent(),
        new FakeExaPeopleSearch(),
        [],
        new FakeAutonomousSourcingProfileJudge(),
        growth,
      ).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      const stage = vi.mocked(runAutonomousSourcingStageStep);
      expect(stage.mock.calls.map(([, command]) => command.scope)).toEqual([
        "targets",
        "employers",
      ]);
      expect(stage.mock.calls[0]![0].growth).toBe(growth);
      expect(stage.mock.calls[0]![1]).toEqual({
        correlationId: ids.correlation,
        cycleId: ids.cycle,
        scope: "targets",
      });
      const [targetsOrder, employersOrder] = stage.mock.invocationCallOrder;
      expect(targetsOrder).toBeLessThan(
        vi.mocked(runAutonomousSourcingPersonaStep).mock
          .invocationCallOrder[0]!,
      );
      expect(employersOrder).toBeGreaterThan(
        vi.mocked(runAutonomousSourcingSearchStep).mock.invocationCallOrder[0]!,
      );
      expect(employersOrder).toBeLessThan(
        vi.mocked(runAutonomousSourcingJudgementStep).mock
          .invocationCallOrder[0]!,
      );
      expect(db.claimAutonomousSourcingStageLookups).toHaveBeenNthCalledWith(
        1,
        ids.cycle,
        "targets",
      );
      expect(db.claimAutonomousSourcingStageLookups).toHaveBeenNthCalledWith(
        2,
        ids.cycle,
        "employers",
      );
    });

    it("keeps the target stage going while it yields and stops it at the budget", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
        async (_dependencies, command) =>
          command.scope === "targets"
            ? stageResult({ outcome: "stage_yielded", pending: 3 })
            : stageResult(),
      );

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "targets"),
      ).toHaveLength(4);
      expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
        expect.objectContaining({ stopReason: "lookup_budget_exhausted" }),
      );
      // The companies it did look up still get their personas.
      expect(runAutonomousSourcingPersonaStep).toHaveBeenCalled();
    });

    it("keeps the employer stage going while it yields and ends the cycle at its budget", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
        async (_dependencies, command) =>
          command.scope === "employers"
            ? stageResult({ outcome: "stage_yielded", pending: 3 })
            : stageResult(),
      );

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(
        vi
          .mocked(runAutonomousSourcingStageStep)
          .mock.calls.filter(([, command]) => command.scope === "employers"),
      ).toHaveLength(6);
      expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
        expect.objectContaining({ stopReason: "lookup_budget_exhausted" }),
      );
      // The people whose employer is known are still judged.
      expect(runAutonomousSourcingJudgementStep).toHaveBeenCalled();
    });

    it("skips the personas, the searches and the employer lookups when a cap stops the target stage", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockResolvedValueOnce(
        stageResult({ stopReason: "monthly_cap_reached" }),
      );

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(runAutonomousSourcingStageStep).toHaveBeenCalledOnce();
      expect(runAutonomousSourcingPersonaStep).not.toHaveBeenCalled();
      expect(runAutonomousSourcingSearchStep).not.toHaveBeenCalled();
      // The profiles already stored are paid for, so they are still judged.
      expect(runAutonomousSourcingJudgementStep).toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
        expect.objectContaining({ stopReason: "monthly_cap_reached" }),
      );
    });

    it("lets a provider stop in the target stage still reach the personas", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockImplementation(
        async (_dependencies, command) =>
          command.scope === "targets"
            ? stageResult({ stopReason: "provider_unavailable" })
            : stageResult(),
      );

      await workflow(db, fakeLookup()).execute({ events: [event()] });

      expect(runAutonomousSourcingPersonaStep).toHaveBeenCalled();
    });

    it("ends the function when a stage step finds the cycle gone", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockResolvedValueOnce(
        stageResult({ outcome: "stale" }),
      );

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome: "stale",
        stopReason: null,
      });
      expect(runAutonomousSourcingPersonaStep).not.toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    });

    it("hands a busy claim back to the engine to retry after the lease", async () => {
      vi.mocked(runAutonomousSourcingStageStep).mockResolvedValueOnce(
        stageResult({
          outcome: "busy",
          retryAt: "2026-11-19T12:11:00.000Z",
        }),
      );

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeDefined();
      expect(runAutonomousSourcingPersonaStep).not.toHaveBeenCalled();
    });

    it("carries no company text in the stage step logs", async () => {
      await workflow(db, fakeLookup()).execute({ events: [event()] });

      const records = logged.filter(({ message }) =>
        message.endsWith("_stage_step"),
      );
      expect(records.map(({ message }) => message)).toEqual([
        "autonomous_sourcing_cycle_target_stage_step",
        "autonomous_sourcing_cycle_employer_stage_step",
      ]);
      assertNoPersonalData("autonomous sourcing stage step logs", records);
    });
  });

  it("carries no company text or claim token in its output", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    const durable = await Promise.all(Object.values(result.state));
    expect(durable.length).toBeGreaterThan(0);
    const serialized = JSON.stringify({ result: result.result, durable });
    expect(serialized).not.toContain(secretCompany);
    expect(serialized).not.toContain("Northwind");
    expect(serialized).not.toContain(ids.claim);
    assertNoPersonalData("autonomous sourcing cycle result", result.result);
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(secretCompany);
    expect(JSON.stringify(logged)).not.toContain(ids.claim);
    assertNoPersonalData("autonomous sourcing cycle log records", logged);
  });

  it("keeps rounds going while a step yields, then finalizes with the stop reason of a spent budget", async () => {
    const waiting: SourcingChatExaAdmissionResult = {
      outcome: "waiting",
      retryAfterMs: 1,
    };
    vi.mocked(db.admitExaCompanyLookup).mockResolvedValue(waiting);
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    // Four target rounds, one target stage round, one persona round, one search round,
    // one employer stage round and one judge round claim and release, and the finalize
    // step claims once more.
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(5);
    expect(db.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(9);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: "lookup_budget_exhausted",
    });
  });

  it("finishes after a yield when the next round does the rest", async () => {
    const waiting: SourcingChatExaAdmissionResult = {
      outcome: "waiting",
      retryAfterMs: 1,
    };
    const admitted: SourcingChatExaAdmissionResult = {
      admissionId: ids.outbox,
      outcome: "admitted",
    };
    vi.mocked(db.admitExaCompanyLookup)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValue(admitted);
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(2);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: null,
    });
  });

  it("finalizes a cycle a cap stopped with that reason and leaves the rest waiting", async () => {
    vi.mocked(db.beginAutonomousSourcingTargetLookup).mockResolvedValue({
      outcome: "monthly_cap_reached",
    });
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    // A cap that stopped the lookups stops the personas too.
    expect(db.claimAutonomousSourcingPersonaStage).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: "monthly_cap_reached",
    });
  });

  it("retries a busy claim after the lease without reaching the provider", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(lookup.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("retries a busy finalize claim after the lease", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed([]))
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:11:00.000Z",
      });

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s claim without reaching the provider or finalizing",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue({ outcome });
      const lookup = fakeLookup();

      const result = await workflow(db, lookup).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(lookup.requests).toHaveLength(0);
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("ends without finalizing when the provider refuses the engine itself", async () => {
    const lookup = new FakeExaCompanySearch({
      errorCode: "provider_credits_exhausted",
      kind: "failure",
      retryable: false,
    });

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      cycleId: ids.cycle,
      outcome: "cycle_failed",
      stopReason: null,
    });
    expect(lookup.requests).toHaveLength(1);
    expect(db.failAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      errorCode: "provider_credits_exhausted",
    });
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("stops with the provider's rate limit and finalizes with it", async () => {
    const lookup = new FakeExaCompanySearch("rate_limited");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(1);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: ids.outbox,
      retryAfterMs: 7_000,
    });
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
      expect.objectContaining({ stopReason: "provider_rate_limited" }),
    );
  });

  it("finalizes with provider_unavailable when no provider is configured", async () => {
    const lookup = new FakeExaCompanySearch("unavailable");

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledWith(
      expect.objectContaining({ stopReason: "provider_unavailable" }),
    );
  });

  it("lets a throwing record port fail the attempt for an Inngest retry, finalizing nothing", async () => {
    vi.mocked(db.recordAutonomousSourcingTargetLookup).mockRejectedValue(
      new Error("Autonomous sourcing database unavailable."),
    );
    const lookup = fakeLookup();

    const result = await workflow(db, lookup).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "Autonomous sourcing database unavailable.",
    });
    expect(lookup.requests).toHaveLength(1);
    expect(db.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.deadLetterAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("returns a replayed finalize without failing", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed([]))
      .mockResolvedValueOnce(claimed([]));
    vi.mocked(db.finalizeAutonomousSourcingCycle).mockResolvedValue({
      outcome: "replayed",
      pendingCount: 0,
      resolvedCount: 1,
      targetsCount: 1,
      unresolvedCount: 0,
    });

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "replayed" });
  });

  it("dead-letters nothing for a Member-visible cycle until the retry budget is spent", async () => {
    // The failure handler is reached only through its named helper.
    const deadLetter = vi.fn().mockResolvedValue({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn();
    await expect(
      settleAutonomousSourcingCycleFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(sleepUntil).not.toHaveBeenCalled();
  });

  it("polls past each live lease before dead-lettering", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:11:00.000Z",
      })
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-11-19T12:22:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleAutonomousSourcingCycleFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(sleepUntil.mock.calls).toEqual([
      [new Date("2026-11-19T12:11:01.000Z"), 0],
      [new Date("2026-11-19T12:22:01.000Z"), 1],
    ]);
  });

  it("settles a replayed or missing cycle without waiting", async () => {
    for (const outcome of ["replayed", "not_found"] as const) {
      const sleepUntil = vi.fn();
      await expect(
        settleAutonomousSourcingCycleFailure(
          vi.fn().mockResolvedValue({ outcome }),
          sleepUntil,
        ),
      ).resolves.toStrictEqual({ outcome });
      expect(sleepUntil).not.toHaveBeenCalled();
    }
  });
});

describe("run autonomous sourcing cycle workflow, persona stage", () => {
  const finalizeCalls = (store: Store) =>
    vi.mocked(store.finalizeAutonomousSourcingCycle).mock.calls;

  function twoPersonas(store: Store) {
    vi.mocked(store.claimAutonomousSourcingPersonaStage).mockResolvedValue(
      personaClaim(2),
    );
    vi.mocked(store.beginAutonomousSourcingPersona)
      .mockResolvedValueOnce(admittedPersona(0))
      .mockResolvedValueOnce(admittedPersona(1));
  }

  it("ends as not available before any lookup, claim or model call when no prompt is active", async () => {
    vi.mocked(db.checkAutonomousSourcingPersonaPrompt).mockResolvedValue({
      outcome: "unavailable",
    });
    vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue(claimed([]));
    const lookup = fakeLookup();
    const agent = new FakeAutonomousSourcingPersonaAgent();

    const result = await workflow(db, lookup, agent).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    expect(agent.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(db.claimAutonomousSourcingPersonaStage).not.toHaveBeenCalled();
    expect(db.beginAutonomousSourcingPersona).not.toHaveBeenCalled();
    // Only the finalize step claims the cycle.
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(db.finalizeAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith({
      claimToken: ids.claim,
      cycleId: ids.cycle,
      stopReason: "persona_prompt_unavailable",
    });
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "persona_prompt_unavailable",
    });
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s gate without reaching anything else",
    async (outcome) => {
      vi.mocked(db.checkAutonomousSourcingPersonaPrompt).mockResolvedValue({
        outcome,
      });
      const lookup = fakeLookup();

      const result = await workflow(db, lookup).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(lookup.requests).toHaveLength(0);
      expect(db.claimAutonomousSourcingCycle).not.toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("writes one persona per planned company between the target list and the finalize", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    twoPersonas(db);
    const agent = new FakeAutonomousSourcingPersonaAgent();

    const result = await workflow(db, fakeLookup(), agent).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(agent.requests).toHaveLength(2);
    expect(db.completeAutonomousSourcingPersona).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(db.completeAutonomousSourcingPersona).mock.calls[0]![0],
    ).toMatchObject({
      outcome: "succeeded",
      persona: { employment: "current", minTenureMonths: 12 },
    });
    expect(finalizeCalls(db)).toEqual([
      [{ claimToken: ids.claim, cycleId: ids.cycle, stopReason: null }],
    ]);
    expect(
      vi.mocked(db.claimAutonomousSourcingPersonaStage).mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(db.finalizeAutonomousSourcingCycle).mock
        .invocationCallOrder[0]!,
    );
  });

  it("carries no persona text or token in its output, its durable state or its logs", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    twoPersonas(db);

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
    ).execute({ events: [event()] });

    const durable = await Promise.all(Object.values(result.state));
    const serialized = JSON.stringify({
      durable,
      logged,
      result: result.result,
    });
    for (const text of [
      "Staff Engineer",
      "Engineering Manager",
      "payment systems",
      ids.claim,
    ]) {
      expect(serialized).not.toContain(text);
    }
    assertNoPersonalData("persona stage durable state", durable);
    assertNoPersonalData("persona stage log records", logged);
    expect(logged.some((entry) => entry.message.includes("persona_step"))).toBe(
      true,
    );
  });

  it("keeps writing while a round yields, and finalizes once a round is done", async () => {
    vi.mocked(runAutonomousSourcingPersonaStep)
      .mockResolvedValueOnce(yieldedStep)
      .mockResolvedValueOnce(yieldedStep);

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    // Two yielded rounds, then the real step finds nothing left.
    expect(runAutonomousSourcingPersonaStep).toHaveBeenCalledTimes(3);
    expect(finalizeCalls(db)[0]![0].stopReason).toBeNull();
  });

  it("finalizes with persona_budget_exhausted after six rounds that all yield", async () => {
    vi.mocked(runAutonomousSourcingPersonaStep).mockResolvedValue(yieldedStep);

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingPersonaStep).toHaveBeenCalledTimes(6);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe(
      "persona_budget_exhausted",
    );
  });

  it("lets a persona stop replace a provider stop from the lookups", async () => {
    vi.mocked(db.claimAutonomousSourcingCycle)
      .mockResolvedValueOnce(claimed())
      .mockResolvedValueOnce(claimed([]));
    twoPersonas(db);
    const agent = new FakeAutonomousSourcingPersonaAgent("unavailable");

    const result = await workflow(
      db,
      new FakeExaCompanySearch("rate_limited"),
      agent,
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(agent.requests).toHaveLength(1);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe(
      "persona_agent_unavailable",
    );
  });

  it.each([
    ["rate_limited", "provider_rate_limited"],
    ["unavailable", "provider_unavailable"],
  ] as const)(
    "still writes personas for the identified companies after a %s lookup stop",
    async (scenario, expected) => {
      vi.mocked(db.claimAutonomousSourcingCycle)
        .mockResolvedValueOnce(claimed())
        .mockResolvedValueOnce(claimed([]));
      twoPersonas(db);
      const agent = new FakeAutonomousSourcingPersonaAgent();

      await workflow(db, new FakeExaCompanySearch(scenario), agent).execute({
        events: [event()],
      });

      expect(agent.requests).toHaveLength(2);
      expect(finalizeCalls(db)[0]![0].stopReason).toBe(expected);
    },
  );

  it("retries a busy persona claim after the lease without calling the agent", async () => {
    vi.mocked(db.claimAutonomousSourcingPersonaStage).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    const agent = new FakeAutonomousSourcingPersonaAgent();

    const result = await workflow(db, fakeLookup(), agent).execute({
      events: [event()],
    });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(agent.requests).toHaveLength(0);
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s persona claim without finalizing",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingPersonaStage).mockResolvedValue({
        outcome,
      });

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("lets a throwing complete door fail the attempt for an Inngest retry, finalizing nothing", async () => {
    twoPersonas(db);
    vi.mocked(db.completeAutonomousSourcingPersona).mockRejectedValue(
      new Error("Autonomous sourcing database unavailable."),
    );
    const agent = new FakeAutonomousSourcingPersonaAgent();

    const result = await workflow(db, fakeLookup(), agent).execute({
      events: [event()],
    });

    expect(result.error).toMatchObject({
      message: "Autonomous sourcing database unavailable.",
    });
    expect(agent.requests).toHaveLength(1);
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.deadLetterAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each([
    "invalid",
    "protected",
    "invalid_then_success",
    "rate_limited",
    "throws",
  ] satisfies AutonomousSourcingPersonaAgentFakeScenario[])(
    "completes the %s scenario through the doors without ever saving a refused persona",
    async (scenario) => {
      vi.mocked(db.claimAutonomousSourcingPersonaStage).mockResolvedValue(
        personaClaim(1),
      );
      vi.mocked(db.beginAutonomousSourcingPersona).mockResolvedValue(
        admittedPersona(0),
      );
      vi.mocked(db.completeAutonomousSourcingPersona).mockImplementation(
        async (command) => ({
          outcome: "recorded",
          personaVersionId: command.persona === null ? null : ids.outbox,
          rowStatus: command.persona === null ? "pending" : "ready",
          versionNumber: command.persona === null ? null : 1,
        }),
      );
      const agent = new FakeAutonomousSourcingPersonaAgent(scenario);

      const result = await workflow(db, fakeLookup(), agent).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      const commands = vi
        .mocked(db.completeAutonomousSourcingPersona)
        .mock.calls.map(([command]) => command);
      const saved = commands.filter((command) => command.persona !== null);
      expect(saved).toHaveLength(scenario === "invalid_then_success" ? 1 : 0);
      for (const command of commands.filter(
        (entry) => entry.persona === null,
      )) {
        expect(command.outcome).not.toBe("succeeded");
      }
    },
  );

  it("never saves a persona whose titles all fall outside the band of the pinned Role Brain version", async () => {
    vi.mocked(db.claimAutonomousSourcingPersonaStage).mockResolvedValue(
      personaClaim(1),
    );
    vi.mocked(db.beginAutonomousSourcingPersona).mockResolvedValue({
      ...admittedPersona(0),
      seniorityBand: {
        levelMax: "senior",
        levelMin: "mid",
        yearsMax: 10,
        yearsMin: 3,
      },
    });
    vi.mocked(db.completeAutonomousSourcingPersona).mockResolvedValue({
      outcome: "recorded",
      personaVersionId: null,
      rowStatus: "pending",
      versionNumber: null,
    });
    const agent = new FakeAutonomousSourcingPersonaAgent("success");

    const result = await workflow(db, fakeLookup(), agent).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    const commands = vi
      .mocked(db.completeAutonomousSourcingPersona)
      .mock.calls.map(([command]) => command);
    expect(commands.map((command) => command.outcome)).toEqual([
      "output_invalid",
      "output_invalid",
    ]);
    expect(commands.every((command) => command.persona === null)).toBe(true);
  });
});

describe("run autonomous sourcing cycle workflow, search stage", () => {
  const finalizeCalls = (store: Store) =>
    vi.mocked(store.finalizeAutonomousSourcingCycle).mock.calls;
  const searchStep = (
    fields: Partial<
      Awaited<ReturnType<typeof runAutonomousSourcingSearchStep>>
    > &
      Pick<
        Awaited<ReturnType<typeof runAutonomousSourcingSearchStep>>,
        "outcome"
      >,
  ) => ({
    pending: 0,
    retryAt: null,
    searched: 0,
    stopReason: null,
    stored: 0,
    suppressed: 0,
    ...fields,
  });

  it("runs one search for each persona between the personas and the finalize", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0), pendingSearch(1)]),
    );
    const people = new FakeExaPeopleSearch();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(people.requests).toHaveLength(2);
    expect(people.requests[0]!.request).toEqual({
      numResults: 12,
      query:
        "Staff Engineer currently at Northwind Synthetic (northwind.example)",
    });
    expect(db.markAutonomousSourcingSearchDispatched).toHaveBeenCalledTimes(2);
    expect(db.persistAutonomousSourcingResults).toHaveBeenCalledTimes(2);
    expect(finalizeCalls(db)).toEqual([
      [{ claimToken: ids.claim, cycleId: ids.cycle, stopReason: null }],
    ]);
    expect(
      vi.mocked(db.persistAutonomousSourcingResults).mock
        .invocationCallOrder[1],
    ).toBeLessThan(
      vi.mocked(db.finalizeAutonomousSourcingCycle).mock
        .invocationCallOrder[0]!,
    );
  });

  it("carries no person, company or persona text in its output, its durable state or its logs", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0)]),
    );

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    const durable = await Promise.all(Object.values(result.state));
    const serialized = JSON.stringify({
      durable,
      logged,
      result: result.result,
    });
    for (const text of [
      "Quillfeather",
      "Mossgrove",
      "linkedin.com",
      "Northwind",
      "Synthetic persona rationale",
      "northwind.example",
      ids.claim,
    ]) {
      expect(serialized).not.toContain(text);
    }
    assertNoPersonalData("search stage durable state", durable);
    assertNoPersonalData("search stage log records", logged);
    expect(logged.some((entry) => entry.message.includes("search_step"))).toBe(
      true,
    );
  });

  it("skips the searches after a hard stop and runs them after a soft one", async () => {
    vi.mocked(db.beginAutonomousSourcingTargetLookup).mockResolvedValue({
      outcome: "cycle_cap_reached",
    });
    await workflow(db, fakeLookup()).execute({ events: [event()] });
    expect(db.claimAutonomousSourcingSearchStage).not.toHaveBeenCalled();

    vi.mocked(runAutonomousSourcingPersonaStep).mockResolvedValueOnce({
      attempts: 0,
      drafted: 0,
      outcome: "personas_done",
      pending: 0,
      retryAt: null,
      skipped: 0,
      stopReason: "persona_prompt_unavailable",
    });
    const hard = database();
    await workflow(hard, fakeLookup()).execute({ events: [event()] });
    expect(hard.claimAutonomousSourcingSearchStage).not.toHaveBeenCalled();
    expect(finalizeCalls(hard)[0]![0].stopReason).toBe(
      "persona_prompt_unavailable",
    );

    vi.mocked(runAutonomousSourcingPersonaStep).mockResolvedValueOnce({
      attempts: 0,
      drafted: 0,
      outcome: "personas_done",
      pending: 0,
      retryAt: null,
      skipped: 0,
      stopReason: "persona_agent_unavailable",
    });
    const soft = database();
    await workflow(soft, fakeLookup()).execute({ events: [event()] });
    expect(soft.claimAutonomousSourcingSearchStage).toHaveBeenCalledTimes(1);
    expect(finalizeCalls(soft)[0]![0].stopReason).toBe(
      "persona_agent_unavailable",
    );
  });

  it("lets a search stop replace a softer earlier one", async () => {
    vi.mocked(runAutonomousSourcingPersonaStep).mockResolvedValueOnce({
      attempts: 0,
      drafted: 0,
      outcome: "personas_done",
      pending: 0,
      retryAt: null,
      skipped: 0,
      stopReason: "persona_agent_unavailable",
    });
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0)]),
    );
    vi.mocked(db.claimAutonomousSourcingSearch).mockResolvedValue({
      outcome: "monthly_cap_reached",
    });
    const people = new FakeExaPeopleSearch();

    await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
    ).execute({ events: [event()] });

    expect(people.requests).toHaveLength(0);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("monthly_cap_reached");
  });

  it("sleeps while a normal search is active, and finalizes with sourcing_search_active after twelve waits", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0)]),
    );
    vi.mocked(db.claimAutonomousSourcingSearch).mockResolvedValue({
      outcome: "waiting",
    });
    const people = new FakeExaPeopleSearch();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
      waitSteps(12),
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(people.requests).toHaveLength(0);
    // Twelve sleeps, then the thirteenth waiting round gives up.
    expect(db.claimAutonomousSourcingSearchStage).toHaveBeenCalledTimes(13);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("sourcing_search_active");
  });

  it("keeps searching while a round waits and finishes once the Role is free", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0)]),
    );
    vi.mocked(db.claimAutonomousSourcingSearch)
      .mockResolvedValueOnce({ outcome: "waiting" })
      .mockResolvedValueOnce({ outcome: "waiting" })
      .mockResolvedValue({
        numResults: 12,
        outcome: "claimed",
        reserveMicroUsd: 9_000,
      });
    const people = new FakeExaPeopleSearch();

    await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
      waitSteps(2),
    ).execute({ events: [event()] });

    expect(people.requests).toHaveLength(1);
    expect(finalizeCalls(db)[0]![0].stopReason).toBeNull();
  });

  it("finalizes with search_budget_exhausted after twenty rounds that all yield", async () => {
    vi.mocked(runAutonomousSourcingSearchStep).mockResolvedValue(
      searchStep({ outcome: "searches_yielded", pending: 3 }),
    );

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingSearchStep).toHaveBeenCalledTimes(20);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("search_budget_exhausted");
  });

  it("sleeps until the shared gate admits again before the next round", async () => {
    vi.mocked(runAutonomousSourcingSearchStep)
      .mockResolvedValueOnce(
        searchStep({
          outcome: "searches_yielded",
          pending: 1,
          retryAt: "2026-11-19T12:30:00.000Z",
        }),
      )
      .mockResolvedValueOnce(searchStep({ outcome: "searches_done" }));

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      new FakeExaPeopleSearch(),
      ["search-cooldown-0"],
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingSearchStep).toHaveBeenCalledTimes(2);
    expect(finalizeCalls(db)[0]![0].stopReason).toBeNull();
  });

  it("retries a busy search claim after the lease without searching", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    const people = new FakeExaPeopleSearch();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
    ).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(people.requests).toHaveLength(0);
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s search claim without finalizing",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue({
        outcome,
      });

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("lets a throwing persist door fail the attempt for an Inngest retry, finalizing nothing", async () => {
    vi.mocked(db.claimAutonomousSourcingSearchStage).mockResolvedValue(
      searchClaim([pendingSearch(0)]),
    );
    vi.mocked(db.persistAutonomousSourcingResults).mockRejectedValue(
      new Error("Autonomous sourcing database unavailable."),
    );
    const people = new FakeExaPeopleSearch();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      people,
    ).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "Autonomous sourcing database unavailable.",
    });
    expect(people.requests).toHaveLength(1);
    expect(db.settleAutonomousSourcingSearch).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.deadLetterAutonomousSourcingCycle).not.toHaveBeenCalled();
  });
});

const judgeProfile = (n: number) => ({
  currentCompanyName: "Acme Analytics",
  currentTitle: "Staff Engineer",
  fullName: `Zed Quillfeather ${String(n)}`,
  profileText: "Led a team of 12 engineers running card payment systems.",
  schemaVersion: 5,
});

describe("run autonomous sourcing cycle workflow, judge stage", () => {
  const finalizeCalls = (store: Store) =>
    vi.mocked(store.finalizeAutonomousSourcingCycle).mock.calls;
  const judgeStep = (
    fields: Partial<AutonomousSourcingJudgementStepResult> &
      Pick<AutonomousSourcingJudgementStepResult, "outcome">,
  ): AutonomousSourcingJudgementStepResult => ({
    calls: 0,
    hidden: 0,
    judged: 0,
    notJudged: 0,
    pending: 0,
    queued: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
  });

  /** One batch of two profiles the doors admit, judge and settle. */
  function oneBatch(store: Store) {
    vi.mocked(store.claimAutonomousSourcingJudgementStage).mockResolvedValue(
      judgementClaim([
        {
          attemptCount: 0,
          batchId: "00000000-0000-4000-8000-000000000861",
          batchIndex: 0,
        },
      ]),
    );
    vi.mocked(store.beginAutonomousSourcingJudgementBatch).mockResolvedValue({
      aiRunId: "00000000-0000-4000-8000-000000000862",
      attemptNumber: 1,
      batchClaimToken: "00000000-0000-4000-8000-000000000863",
      examples: [],
      jsonSchema: { type: "object" },
      learnings: [],
      learningsVersionId: null,
      model: "gpt-6-sol",
      outcome: "admitted",
      projectionVersion: 1,
      promptTemplate: "Judge each profile.",
      promptVersionId: ids.outbox,
      reasoningEffort: "medium",
      roleBrain: {
        antiPatterns: [],
        locationRule: [],
        mustHaveKeys: ["must_have:1"],
        mustHaves: [{ stableKey: "must_have:1", text: "Runs payments" }],
        niceToHaves: [],
        seniority: [],
        targetBackgrounds: [],
      },
      rows: [1, 2].map((n) => ({
        profileJson: judgeProfile(n),
        profileSnapshotId: `00000000-0000-4000-8000-00000000087${String(n)}`,
        resultId: `00000000-0000-4000-8000-00000000088${String(n)}`,
      })),
      seniorityBand: null,
    });
    vi.mocked(store.settleAutonomousSourcingJudgementBatch).mockResolvedValue({
      batchStatus: "persisted",
      hiddenCount: 0,
      invalidCount: 0,
      judgedCount: 2,
      notJudgedCount: 0,
      outcome: "settled",
      queuedCount: 2,
    });
  }

  it("ends as not available before any lookup, persona or search when the judge prompt is not active", async () => {
    vi.mocked(db.pinAutonomousSourcingJudgementPrompt).mockResolvedValue({
      outcome: "unavailable",
    });
    vi.mocked(db.claimAutonomousSourcingCycle).mockResolvedValue(claimed([]));
    const lookup = fakeLookup();
    const agent = new FakeAutonomousSourcingPersonaAgent();
    const people = new FakeExaPeopleSearch();
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(db, lookup, agent, people, [], judge).execute(
      {
        events: [event()],
      },
    );

    expect(result.error).toBeUndefined();
    expect(lookup.requests).toHaveLength(0);
    expect(agent.requests).toHaveLength(0);
    expect(people.requests).toHaveLength(0);
    expect(judge.requests).toHaveLength(0);
    expect(db.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(db.claimAutonomousSourcingPersonaStage).not.toHaveBeenCalled();
    expect(db.claimAutonomousSourcingSearchStage).not.toHaveBeenCalled();
    expect(db.claimAutonomousSourcingJudgementStage).not.toHaveBeenCalled();
    // Only the finalize step claims the cycle.
    expect(db.claimAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(finalizeCalls(db)).toEqual([
      [
        {
          claimToken: ids.claim,
          cycleId: ids.cycle,
          stopReason: "judge_prompt_unavailable",
        },
      ],
    ]);
    expect(result.result).toMatchObject({
      outcome: "completed",
      stopReason: "judge_prompt_unavailable",
    });
  });

  it("pins the judge prompt only once the persona prompt is available", async () => {
    vi.mocked(db.checkAutonomousSourcingPersonaPrompt).mockResolvedValue({
      outcome: "unavailable",
    });
    await workflow(db, fakeLookup()).execute({ events: [event()] });
    expect(db.pinAutonomousSourcingJudgementPrompt).not.toHaveBeenCalled();
    expect(db.claimAutonomousSourcingJudgementStage).not.toHaveBeenCalled();
    expect(finalizeCalls(db)[0]![0].stopReason).toBe(
      "persona_prompt_unavailable",
    );
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s pin without reaching anything else",
    async (outcome) => {
      vi.mocked(db.pinAutonomousSourcingJudgementPrompt).mockResolvedValue({
        outcome,
      });
      const lookup = fakeLookup();

      const result = await workflow(db, lookup).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(lookup.requests).toHaveLength(0);
      expect(db.claimAutonomousSourcingCycle).not.toHaveBeenCalled();
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("judges the waiting profiles between the searches and the finalize", async () => {
    oneBatch(db);
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      new FakeExaPeopleSearch(),
      [],
      judge,
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(1);
    expect(judge.requests[0]!.input.profiles.map((p) => p.ref)).toEqual([
      "p1",
      "p2",
    ]);
    expect(JSON.stringify(judge.requests[0]!.input)).not.toContain(
      "Quillfeather",
    );
    expect(db.settleAutonomousSourcingJudgementBatch).toHaveBeenCalledTimes(1);
    expect(finalizeCalls(db)).toEqual([
      [{ claimToken: ids.claim, cycleId: ids.cycle, stopReason: null }],
    ]);
    expect(
      vi.mocked(db.settleAutonomousSourcingJudgementBatch).mock
        .invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(db.finalizeAutonomousSourcingCycle).mock
        .invocationCallOrder[0]!,
    );
  });

  it("settles a person outside the band the cycle pinned as no, with the level and fit, and a person inside it as the judge said", async () => {
    oneBatch(db);
    const admitted = await db.beginAutonomousSourcingJudgementBatch({
      batchId: "00000000-0000-4000-8000-000000000861",
      claimToken: ids.claim,
      cycleId: ids.cycle,
    });
    if (admitted.outcome !== "admitted") throw new Error("expected admitted");
    const titled = (title: string) => ({
      ...judgeProfile(1),
      currentEmployment: [
        {
          companyId: 7,
          employerName: "Acme Analytics",
          endDate: null,
          startDate: { precision: "month", value: "2019-03" },
          title,
        },
      ],
    });
    vi.mocked(db.beginAutonomousSourcingJudgementBatch).mockResolvedValue({
      ...admitted,
      rows: [
        { ...admitted.rows[0]!, profileJson: titled("VP of Engineering") },
        { ...admitted.rows[1]!, profileJson: titled("Senior Engineer") },
      ],
      seniorityBand: {
        levelMax: "senior",
        levelMin: "mid",
        yearsMax: 10,
        yearsMin: 3,
      },
    });
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      new FakeExaPeopleSearch(),
      [],
      judge,
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    const command = vi.mocked(db.settleAutonomousSourcingJudgementBatch).mock
      .calls[0]![0];
    expect(
      (command.rows ?? []).map((row) =>
        row.status === "judged"
          ? [
              row.verdict,
              row.modelVerdict,
              row.seniorityLevel,
              row.seniorityFit,
            ]
          : null,
      ),
    ).toEqual([
      ["no", "strong", "executive", "above"],
      ["strong", "strong", "senior", "within"],
    ]);
    const serialized = JSON.stringify({
      durable: await Promise.all(Object.values(result.state)),
      judged: judge.requests,
    });
    expect(serialized).not.toContain("levelMin");
    expect(serialized).not.toContain("seniorityFit");
  });

  it("carries no reason, evidence or profile text in its output, its durable state or its logs", async () => {
    oneBatch(db);
    const result = await workflow(
      db,
      fakeLookup(),
      new FakeAutonomousSourcingPersonaAgent(),
      new FakeExaPeopleSearch(),
      [],
      new FakeAutonomousSourcingProfileJudge(),
    ).execute({ events: [event()] });

    const durable = await Promise.all(Object.values(result.state));
    const serialized = JSON.stringify({
      durable,
      logged,
      result: result.result,
    });
    for (const forbidden of [
      "Quillfeather",
      "Meets the must-haves",
      "Led a team of 12",
      "Staff Engineer",
      ids.claim,
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    assertNoPersonalData("autonomous sourcing judge step output", durable);
    assertNoPersonalData("autonomous sourcing judge log records", logged);
    expect(
      logged.some(
        (record) =>
          record.message === "autonomous_sourcing_cycle_judgement_step" &&
          record.fields.judged === 2 &&
          record.fields.queued === 2,
      ),
    ).toBe(true);
  });

  it("keeps judging while a round yields, and finalizes once a round is done", async () => {
    vi.mocked(runAutonomousSourcingJudgementStep)
      .mockResolvedValueOnce(
        judgeStep({ outcome: "judgement_yielded", pending: 3 }),
      )
      .mockResolvedValueOnce(
        judgeStep({ outcome: "judgement_yielded", pending: 1 }),
      )
      .mockResolvedValueOnce(judgeStep({ outcome: "judgement_done" }));

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingJudgementStep).toHaveBeenCalledTimes(3);
    expect(finalizeCalls(db)[0]![0].stopReason).toBeNull();
  });

  it("finalizes with judge_budget_exhausted after forty rounds that all yield", async () => {
    vi.mocked(runAutonomousSourcingJudgementStep).mockResolvedValue(
      judgeStep({ outcome: "judgement_yielded", pending: 1 }),
    );

    const result = await workflow(db, fakeLookup()).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingJudgementStep).toHaveBeenCalledTimes(40);
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("judge_budget_exhausted");
  });

  it("sleeps until a rate-limited judge may be asked again, then goes on", async () => {
    vi.mocked(runAutonomousSourcingJudgementStep)
      .mockResolvedValueOnce(
        judgeStep({
          outcome: "judgement_backoff",
          pending: 1,
          retryAt: "2026-11-19T12:00:30.000Z",
        }),
      )
      .mockResolvedValueOnce(judgeStep({ outcome: "judgement_done" }));

    const result = await workflow(db, fakeLookup(), undefined, undefined, [
      "judge-backoff-1",
    ]).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(runAutonomousSourcingJudgementStep).toHaveBeenCalledTimes(2);
    expect(finalizeCalls(db)[0]![0].stopReason).toBeNull();
  });

  it("retries a busy judge claim after the lease without calling the judge", async () => {
    vi.mocked(db.claimAutonomousSourcingJudgementStage).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(
      db,
      fakeLookup(),
      undefined,
      undefined,
      [],
      judge,
    ).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_sourcing_cycle_claim_busy",
      name: "RetryAfterError",
    });
    expect(judge.requests).toHaveLength(0);
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns a %s judge claim without finalizing",
    async (outcome) => {
      vi.mocked(db.claimAutonomousSourcingJudgementStage).mockResolvedValue({
        outcome,
      });

      const result = await workflow(db, fakeLookup()).execute({
        events: [event()],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        cycleId: ids.cycle,
        outcome,
        stopReason: null,
      });
      expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("still judges after the switch is turned off or a cap is reached, and keeps that stop reason", async () => {
    for (const stop of [
      "not_enabled",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ] as const) {
      const store = database();
      vi.mocked(store.beginAutonomousSourcingTargetLookup).mockResolvedValue({
        outcome: stop,
      });
      vi.mocked(runAutonomousSourcingJudgementStep).mockResolvedValueOnce(
        judgeStep({
          outcome: "judgement_done",
          stopReason: "judge_unavailable",
        }),
      );
      await workflow(store, fakeLookup()).execute({ events: [event()] });
      expect(runAutonomousSourcingJudgementStep).toHaveBeenCalledTimes(1);
      expect(finalizeCalls(store)[0]![0].stopReason).toBe(stop);
      vi.mocked(runAutonomousSourcingJudgementStep).mockClear();
    }
  });

  it("skips the judge when the Role is inactive", async () => {
    vi.mocked(db.beginAutonomousSourcingTargetLookup).mockResolvedValue({
      outcome: "role_inactive",
    });

    await workflow(db, fakeLookup()).execute({ events: [event()] });

    expect(db.claimAutonomousSourcingJudgementStage).not.toHaveBeenCalled();
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("role_inactive");
  });

  it("lets a judge stop replace a softer earlier stop", async () => {
    vi.mocked(runAutonomousSourcingPersonaStep).mockResolvedValueOnce({
      attempts: 0,
      drafted: 0,
      outcome: "personas_done",
      pending: 0,
      retryAt: null,
      skipped: 0,
      stopReason: "persona_agent_unavailable",
    });
    vi.mocked(runAutonomousSourcingJudgementStep).mockResolvedValueOnce(
      judgeStep({ outcome: "judgement_done", stopReason: "judge_unavailable" }),
    );

    await workflow(db, fakeLookup()).execute({ events: [event()] });

    expect(finalizeCalls(db)[0]![0].stopReason).toBe("judge_unavailable");
  });

  it("stops with judge_unavailable when the judge is not configured", async () => {
    oneBatch(db);
    const judge = new FakeAutonomousSourcingProfileJudge("unavailable");

    const result = await workflow(
      db,
      fakeLookup(),
      undefined,
      undefined,
      [],
      judge,
    ).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(1);
    expect(
      vi.mocked(db.settleAutonomousSourcingJudgementBatch).mock.calls[0]![0],
    ).toMatchObject({
      errorCode: "configuration_unavailable",
      outcome: "judge_unavailable",
    });
    expect(finalizeCalls(db)[0]![0].stopReason).toBe("judge_unavailable");
  });

  it("lets a throwing settle door fail the attempt for an Inngest retry, finalizing nothing", async () => {
    oneBatch(db);
    vi.mocked(db.settleAutonomousSourcingJudgementBatch).mockRejectedValue(
      new Error("Autonomous sourcing database unavailable."),
    );
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(
      db,
      fakeLookup(),
      undefined,
      undefined,
      [],
      judge,
    ).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "Autonomous sourcing database unavailable.",
    });
    expect(judge.requests).toHaveLength(1);
    expect(db.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(db.deadLetterAutonomousSourcingCycle).not.toHaveBeenCalled();
  });
});
