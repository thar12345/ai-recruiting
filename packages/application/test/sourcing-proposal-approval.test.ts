import { describe, expect, it, vi } from "vitest";

import {
  sourcingRunDefaultCostCapMicroUsd,
  sourcingSearchSpecSchema,
} from "@provena/contracts";

import {
  approveAndRunSourcingProposal,
  continueExaSourcingSearch,
  requestExaSourcingRun,
  sourcingProposalRunSettings,
  type ApproveAndRunSourcingProposalCommand,
  type ApproveAndRunSourcingProposalPort,
  type ContinueExaSourcingSearchCommand,
  type ContinueExaSourcingSearchPort,
} from "../src/index.ts";

const actorAuthUserId = "11111111-1111-4111-8111-111111111111";
const actorMemberId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const strategyId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";
const companyId = "66666666-6666-4666-8666-666666666666";
const roleBrainVersionId = "77777777-7777-4777-8777-777777777777";
const companyBrainVersionId = "88888888-8888-4888-8888-888888888888";
const idempotencyKey = "99999999-9999-4999-8999-999999999999";
const correlationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherStrategyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const runId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const jobId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const outboxEventId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const exaSpec = sourcingSearchSpecSchema.parse({
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: {
    schemaVersion: 1,
    variants: [{ query: "SDRs in New York", numResults: 10 }],
  },
  ranking: [],
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

const crustSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

function workspace(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    activeRun: null,
    approval: null,
    currentVersion: Object.freeze({
      changeReason: null,
      createdAt: new Date("2026-09-17T00:00:00.000Z"),
      createdByName: "Sourcing CPL",
      criteriaDisplayText: "No ranking criteria yet.",
      filtersDisplayText: "SDRs in New York",
      id: versionId,
      source: "human_edit",
      spec: exaSpec,
      versionNumber: 1,
    }),
    currentVersionId: versionId,
    latestApprovedVersionId: null,
    latestEstimate: null,
    latestRun: null,
    lockVersion: BigInt(1),
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: Object.freeze([]),
    turns: Object.freeze([]),
    ...overrides,
  });
}

function activation(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    outcome: "loaded",
    snapshot: Object.freeze({
      companyBrainVersionId,
      companyId,
      readiness: "strategy_not_approved",
      roleBrainVersionId,
      roleId,
      roleLockVersion: BigInt(5),
      roleStatus: "active",
      strategyId,
      strategyLockVersion: BigInt(1),
      strategyVersionId: versionId,
      timeZone: "UTC",
      ...overrides,
    }),
  });
}

const approved = Object.freeze({
  latestApprovedVersionId: versionId,
  lockVersion: BigInt(2),
  outcome: "approved",
  strategyId,
});

const activated = Object.freeze({
  activatedAt: new Date("2026-11-13T00:00:00.000Z"),
  outcome: "activated",
  roleId,
  roleLockVersion: BigInt(6),
});

function created(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    companyId,
    jobId,
    outboxEventId,
    outcome: "created",
    roleId,
    runId,
    runNumber: 1,
    wasReplayed: false,
    ...overrides,
  };
}

const turn = Object.freeze({
  agentReply: null,
  analysis: null,
  answers: null,
  assumptions: [],
  baseVersionId: null,
  baseVersionNumber: null,
  completedAt: null,
  components: null,
  costMicroUsd: 0,
  createdAt: new Date("2026-11-13T00:00:00.000Z"),
  envelopeVersion: null,
  errorCode: null,
  estimate: null,
  id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  kind: "message",
  memberMessage: "Narrower",
  preview: null,
  progressDetail: null,
  progressLabel: "queued",
  questions: null,
  resultVersionId: null,
  status: "processing",
  turnIntent: null,
  webSources: [],
});

function makePort() {
  const port = {
    activateRoleForSourcing: vi.fn(),
    loadRoleSourcingActivation: vi.fn(),
    loadSourcingWorkspace: vi.fn(),
    requestSourcingRun: vi.fn(),
    setSourcingStrategyApproval: vi.fn(),
  };
  port.loadRoleSourcingActivation.mockResolvedValue(activation());
  port.loadSourcingWorkspace.mockResolvedValue(workspace());
  port.setSourcingStrategyApproval.mockResolvedValue(approved);
  port.activateRoleForSourcing.mockResolvedValue(activated);
  port.requestSourcingRun.mockResolvedValue(created());
  return port;
}

type FakePort = ReturnType<typeof makePort>;

// The fakes are plain vi.fn()s; the port's own types are what the command is
// typed against.
const asPort = (port: FakePort) =>
  port as unknown as ApproveAndRunSourcingProposalPort;

const command: ApproveAndRunSourcingProposalCommand = Object.freeze({
  actorAuthUserId,
  actorMemberId,
  correlationId,
  expectedLockVersion: BigInt(1),
  expectedRoleLockVersion: null,
  idempotencyKey,
  reviewedTimeZone: null,
  roleId,
  strategyId,
  versionId,
});

const draftCommand: ApproveAndRunSourcingProposalCommand = Object.freeze({
  ...command,
  expectedRoleLockVersion: BigInt(5),
  reviewedTimeZone: "America/Toronto",
});

const clock = Object.freeze({
  now: () => new Date("2026-11-13T12:00:00.000Z"),
});

const run = (
  port: FakePort,
  overrides: Partial<ApproveAndRunSourcingProposalCommand> = {},
) =>
  approveAndRunSourcingProposal(
    asPort(port),
    { ...command, ...overrides },
    clock,
  );

const nothingWritten = (port: FakePort) => {
  expect(port.setSourcingStrategyApproval).not.toHaveBeenCalled();
  expect(port.activateRoleForSourcing).not.toHaveBeenCalled();
  expect(port.requestSourcingRun).not.toHaveBeenCalled();
};

describe("approveAndRunSourcingProposal", () => {
  it("refuses malformed compensation before approval or activation writes", async () => {
    const port = makePort();
    const result = await run(port, {
      compensationPolicy: {
        source: "search_override",
        roleBrainVersionId: null,
        budgets: [
          {
            basis: "base",
            currency: "CAD",
            period: "annual",
            min: 200_000,
            max: 100_000,
          },
        ],
      },
    });
    expect(result).toMatchObject({
      outcome: "run_refused",
      landed: { activation: "none", approval: "none" },
    });
    nothingWritten(port);
  });
  it("approves an active Role's version, then requests the run", async () => {
    const port = makePort();
    const outcome = await run(port);

    expect(outcome).toEqual({
      landed: { activation: "not_needed", approval: "approved" },
      outcome: "run_requested",
      run: {
        companyId,
        jobId,
        outboxEventId,
        roleId,
        runId,
        runNumber: 1,
        wasReplayed: false,
      },
    });
    expect(port.setSourcingStrategyApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        approved: true,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        roleId,
        strategyId,
      }),
    );
    expect(port.activateRoleForSourcing).not.toHaveBeenCalled();
    // The run is pinned to the lock the approval produced.
    expect(port.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey,
        roleId,
        strategyId,
        versionId,
        versionLockVersion: BigInt(2),
      }),
    );
  });

  it("approves, activates a draft Role, then requests the run, in that order", async () => {
    const port = makePort();
    port.loadRoleSourcingActivation.mockResolvedValue(
      activation({ roleStatus: "draft" }),
    );
    const outcome = await approveAndRunSourcingProposal(
      asPort(port),
      draftCommand,
      clock,
    );

    expect(outcome).toMatchObject({
      landed: { activation: "activated", approval: "approved" },
      outcome: "run_requested",
    });
    expect(port.activateRoleForSourcing).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCompanyBrainVersionId: companyBrainVersionId,
        expectedCompanyId: companyId,
        expectedRoleBrainVersionId: roleBrainVersionId,
        expectedRoleLockVersion: BigInt(5),
        expectedStrategyId: strategyId,
        // The strategy's lock after the approval just written.
        expectedStrategyLockVersion: BigInt(2),
        expectedStrategyVersionId: versionId,
        idempotencyKey,
        reviewedTimeZone: "America/Toronto",
        roleId,
      }),
    );
    const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
      mock.mock.invocationCallOrder[0] ?? Number.NaN;
    expect(order(port.setSourcingStrategyApproval)).toBeLessThan(
      order(port.activateRoleForSourcing),
    );
    expect(order(port.activateRoleForSourcing)).toBeLessThan(
      order(port.requestSourcingRun),
    );
  });

  it("trims the reviewed time zone before activating", async () => {
    const port = makePort();
    port.loadRoleSourcingActivation.mockResolvedValue(
      activation({ roleStatus: "draft" }),
    );
    await approveAndRunSourcingProposal(
      asPort(port),
      { ...draftCommand, reviewedTimeZone: "  America/Toronto " },
      clock,
    );
    expect(port.activateRoleForSourcing).toHaveBeenCalledWith(
      expect.objectContaining({ reviewedTimeZone: "America/Toronto" }),
    );
  });

  describe("a version that is already approved", () => {
    const approvedWorkspace = (
      overrides: Readonly<Record<string, unknown>> = {},
    ) => workspace({ latestApprovedVersionId: versionId, ...overrides });

    it("is not approved a second time", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(approvedWorkspace());
      const outcome = await run(port);

      expect(outcome).toMatchObject({
        landed: { activation: "not_needed", approval: "already_approved" },
        outcome: "run_requested",
      });
      expect(port.setSourcingStrategyApproval).not.toHaveBeenCalled();
      expect(port.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({ versionLockVersion: BigInt(1) }),
      );
    });

    it("does not compare the strategy lock the approval itself moved", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(
        approvedWorkspace({ lockVersion: BigInt(2) }),
      );
      const outcome = await run(port, { expectedLockVersion: BigInt(1) });

      expect(outcome.outcome).toBe("run_requested");
      expect(port.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({ versionLockVersion: BigInt(2) }),
      );
    });

    it("still refuses a version that is no longer the current one", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(
        approvedWorkspace({
          currentVersionId: "00000000-0000-4000-8000-000000000999",
        }),
      );
      expect(await run(port)).toEqual({
        code: "not_current_version",
        outcome: "precheck_refused",
      });
      nothingWritten(port);
    });

    it("still compares the lock for a version that is current but not approved", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(
        workspace({ lockVersion: BigInt(2) }),
      );
      expect(await run(port)).toEqual({
        code: "not_current_version",
        outcome: "precheck_refused",
      });
      nothingWritten(port);
    });
  });

  describe("a read that is refused", () => {
    it.each(["actor_forbidden", "role_not_found", "thread_not_found"] as const)(
      "names a Role read refused as %s and reads no further",
      async (code) => {
        const port = makePort();
        port.loadRoleSourcingActivation.mockResolvedValue({ outcome: code });
        expect(await run(port)).toEqual({ code, outcome: "read_refused" });
        expect(port.loadSourcingWorkspace).not.toHaveBeenCalled();
        nothingWritten(port);
      },
    );

    it.each(["actor_forbidden", "role_not_found", "thread_not_found"] as const)(
      "names a workspace read refused as %s",
      async (code) => {
        const port = makePort();
        port.loadSourcingWorkspace.mockResolvedValue({ outcome: code });
        expect(await run(port)).toEqual({ code, outcome: "read_refused" });
        nothingWritten(port);
      },
    );
  });

  describe("what is refused before anything is written", () => {
    it.each([
      [
        "a paused Role",
        activation({ roleStatus: "paused" }),
        workspace(),
        "role_locked",
      ],
      [
        "an archived Role",
        activation({ roleStatus: "archived" }),
        workspace(),
        "role_locked",
      ],
      [
        "an inactive Company",
        activation({ readiness: "company_inactive" }),
        workspace(),
        "company_inactive",
      ],
      [
        "a workspace with no current version",
        activation(),
        workspace({ currentVersion: null, currentVersionId: null }),
        "not_current_version",
      ],
      [
        "a version that is not the card's",
        activation(),
        workspace({
          currentVersionId: "00000000-0000-4000-8000-000000000999",
        }),
        "not_current_version",
      ],
      [
        "a stale strategy lock",
        activation(),
        workspace({ lockVersion: BigInt(0) }),
        "not_current_version",
      ],
      [
        "a Role Brain that is not approved",
        activation(),
        workspace({ roleBrainApproved: false }),
        "role_brain_not_approved",
      ],
      [
        "a version with no query plan",
        activation(),
        workspace({
          currentVersion: Object.freeze({
            changeReason: null,
            createdAt: new Date("2026-09-17T00:00:00.000Z"),
            createdByName: "Sourcing CPL",
            criteriaDisplayText: "No ranking criteria yet.",
            filtersDisplayText: "current title",
            id: versionId,
            source: "human_edit",
            spec: crustSpec,
            versionNumber: 1,
          }),
        }),
        "plan_missing",
      ],
      [
        "an answer in flight on the chat",
        activation(),
        workspace({ turns: [turn] }),
        "turn_in_flight",
      ],
      [
        "a chat the list marks as answering",
        activation(),
        workspace({
          threads: [
            {
              approved: false,
              archivedAt: null,
              archivedByName: null,
              createdAt: new Date("2026-11-13T00:00:00.000Z"),
              hasActiveTurn: true,
              id: strategyId,
              lastActivityAt: new Date("2026-11-13T00:00:00.000Z"),
              lockVersion: BigInt(1),
              newestRunSource: null,
              threadNumber: 1,
              title: null,
            },
          ],
        }),
        "turn_in_flight",
      ],
    ])("refuses %s, writing nothing", async (_name, role, space, code) => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(role);
      port.loadSourcingWorkspace.mockResolvedValue(space);
      expect(await run(port)).toEqual({ code, outcome: "precheck_refused" });
      nothingWritten(port);
    });

    const activeRunOf = (owner: string) => ({
      costMicroUsd: 0,
      id: runId,
      runNumber: 1,
      startedAt: new Date("2026-11-13T00:00:00.000Z"),
      status: "running",
      strategyId: owner,
    });

    it.each([
      ["this chat", strategyId, "run_active"],
      ["another chat", otherStrategyId, "other_thread_run_active"],
    ])("refuses a search running on %s", async (_name, owner, code) => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(
        workspace({ activeRun: activeRunOf(owner), runActive: true }),
      );
      expect(await run(port)).toEqual({ code, outcome: "precheck_refused" });
      nothingWritten(port);
    });

    it("refuses a draft Role whose lock moved since the card was drawn", async () => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(
        activation({ roleLockVersion: BigInt(6), roleStatus: "draft" }),
      );
      expect(
        await approveAndRunSourcingProposal(asPort(port), draftCommand, clock),
      ).toEqual({ code: "role_changed", outcome: "precheck_refused" });
      nothingWritten(port);
    });

    it.each([
      ["no time zone", { reviewedTimeZone: null }],
      ["a blank time zone", { reviewedTimeZone: "   " }],
      ["no Role lock version", { expectedRoleLockVersion: null }],
    ])("refuses a draft Role with %s", async (_name, overrides) => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(
        activation({ roleStatus: "draft" }),
      );
      expect(
        await approveAndRunSourcingProposal(
          asPort(port),
          { ...draftCommand, ...overrides },
          clock,
        ),
      ).toEqual({ code: "time_zone_missing", outcome: "precheck_refused" });
      nothingWritten(port);
    });
  });

  describe("an approval that is refused", () => {
    it.each([
      ["role_locked", "sourcing_workspace_role_locked"],
      ["role_brain_not_approved", "sourcing_workspace_role_brain_not_approved"],
      ["role_not_found", "sourcing_workspace_role_not_found"],
      ["run_active", "sourcing_workspace_run_active"],
      ["conflict", "sourcing_workspace_conflict"],
      ["actor_forbidden", "sourcing_workspace_forbidden"],
    ])(
      "names %s and lands nothing, requesting nothing else",
      async (portOutcome, code) => {
        const port = makePort();
        port.setSourcingStrategyApproval.mockResolvedValue({
          latestApprovedVersionId: null,
          lockVersion: null,
          outcome: portOutcome,
          strategyId: null,
        });
        const outcome = await run(port);
        expect(outcome).toMatchObject({
          error: { code },
          outcome: "approval_refused",
        });
        expect(outcome).not.toHaveProperty("landed");
        expect(port.activateRoleForSourcing).not.toHaveBeenCalled();
        expect(port.requestSourcingRun).not.toHaveBeenCalled();
      },
    );
  });

  describe("an activation that is refused", () => {
    const draftActivation = () =>
      activation({ roleStatus: "draft", timeZone: null });

    it.each([
      "role_brain_not_approved",
      "company_inactive",
      "role_inactive",
      "strategy_not_approved",
      "strategy_empty",
      "time_zone_missing",
      "invalid_request",
      "conflict",
      "actor_forbidden",
      "role_not_found",
    ] as const)(
      "keeps the approval and requests no search when it is %s",
      async (reason) => {
        const port = makePort();
        port.loadRoleSourcingActivation.mockResolvedValue(draftActivation());
        port.activateRoleForSourcing.mockResolvedValue({
          activatedAt: null,
          outcome: reason,
          roleId: null,
          roleLockVersion: null,
        });
        expect(
          await approveAndRunSourcingProposal(
            asPort(port),
            draftCommand,
            clock,
          ),
        ).toEqual({
          landed: { activation: "none", approval: "approved" },
          outcome: "activation_refused",
          reason,
        });
        expect(port.requestSourcingRun).not.toHaveBeenCalled();
      },
    );

    it("refuses a draft Role that has no approved Role Brain after the approval", async () => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(
        activation({ roleBrainVersionId: null, roleStatus: "draft" }),
      );
      expect(
        await approveAndRunSourcingProposal(asPort(port), draftCommand, clock),
      ).toEqual({
        landed: { activation: "none", approval: "approved" },
        outcome: "activation_refused",
        reason: "role_brain_not_approved",
      });
      expect(port.activateRoleForSourcing).not.toHaveBeenCalled();
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    });

    it("finishes the rest when the same command runs again with the same key", async () => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(draftActivation());
      port.activateRoleForSourcing.mockResolvedValueOnce({
        activatedAt: null,
        outcome: "conflict",
        roleId: null,
        roleLockVersion: null,
      });

      const first = await approveAndRunSourcingProposal(
        asPort(port),
        draftCommand,
        clock,
      );
      expect(first).toMatchObject({
        landed: { activation: "none", approval: "approved" },
        outcome: "activation_refused",
      });
      expect(port.setSourcingStrategyApproval).toHaveBeenCalledOnce();

      // The approval moved the strategy lock and approved the version.
      port.loadSourcingWorkspace.mockResolvedValue(
        workspace({
          latestApprovedVersionId: versionId,
          lockVersion: BigInt(2),
        }),
      );
      const second = await approveAndRunSourcingProposal(
        asPort(port),
        draftCommand,
        clock,
      );

      expect(second).toMatchObject({
        landed: { activation: "activated", approval: "already_approved" },
        outcome: "run_requested",
      });
      expect(port.setSourcingStrategyApproval).toHaveBeenCalledOnce();
      expect(port.activateRoleForSourcing).toHaveBeenCalledTimes(2);
      for (const [activationCommand] of port.activateRoleForSourcing.mock
        .calls) {
        expect(activationCommand).toMatchObject({
          idempotencyKey,
          expectedStrategyLockVersion: BigInt(2),
        });
      }
      expect(port.requestSourcingRun).toHaveBeenCalledOnce();
      expect(port.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey }),
      );
    });
  });

  describe("a search that is refused", () => {
    it("keeps the approval and the activation", async () => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(
        activation({ roleStatus: "draft" }),
      );
      port.requestSourcingRun.mockResolvedValue({
        blockingStrategyId: otherStrategyId,
        outcome: "run_active",
      });
      expect(
        await approveAndRunSourcingProposal(asPort(port), draftCommand, clock),
      ).toEqual({
        error: {
          blockingStrategyId: otherStrategyId,
          code: "run_active",
          kind: "conflict",
        },
        landed: { activation: "activated", approval: "approved" },
        outcome: "run_refused",
      });
    });

    it.each([
      ["plan_missing", "sourcing_run_plan_missing"],
      ["role_brain_not_approved", "role_brain_not_approved"],
      ["role_locked", "role_locked"],
      ["not_approved", "sourcing_strategy_not_approved"],
      ["conflict", "sourcing_run_conflict"],
    ])("names %s after the approval", async (portOutcome, code) => {
      const port = makePort();
      port.requestSourcingRun.mockResolvedValue({ outcome: portOutcome });
      expect(await run(port)).toMatchObject({
        error: { code },
        landed: { activation: "not_needed", approval: "approved" },
        outcome: "run_refused",
      });
    });
  });

  describe("a port that throws", () => {
    it("reports the run unavailable, with what landed, after the approval", async () => {
      const port = makePort();
      port.requestSourcingRun.mockRejectedValue(new Error("boom"));
      expect(await run(port)).toEqual({
        landed: { activation: "not_needed", approval: "approved" },
        outcome: "unavailable",
        step: "run",
      });
    });

    it("reports the activation unavailable, with the approval that landed", async () => {
      const port = makePort();
      port.loadRoleSourcingActivation.mockResolvedValue(
        activation({ roleStatus: "draft" }),
      );
      port.activateRoleForSourcing.mockRejectedValue(new Error("boom"));
      expect(
        await approveAndRunSourcingProposal(asPort(port), draftCommand, clock),
      ).toEqual({
        landed: { activation: "none", approval: "approved" },
        outcome: "unavailable",
        step: "activation",
      });
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    });

    it("lets a throw propagate when nothing had landed", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(
        workspace({ latestApprovedVersionId: versionId }),
      );
      port.requestSourcingRun.mockRejectedValue(new Error("boom"));
      await expect(run(port)).rejects.toThrow("boom");
    });

    it("lets an approval that throws propagate", async () => {
      const port = makePort();
      port.setSourcingStrategyApproval.mockRejectedValue(new Error("boom"));
      await expect(run(port)).rejects.toThrow("boom");
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    });
  });

  it("passes a replayed run through, with no outbox event to wake", async () => {
    const port = makePort();
    port.requestSourcingRun.mockResolvedValue(
      created({ outboxEventId: null, outcome: "replayed", wasReplayed: true }),
    );
    expect(await run(port)).toMatchObject({
      outcome: "run_requested",
      run: { outboxEventId: null, wasReplayed: true },
    });
  });

  it("asks for the run settings the command owns, whatever the caller", async () => {
    const port = makePort();
    await run(port);
    expect(port.requestSourcingRun).toHaveBeenCalledWith({
      actorAuthUserId,
      actorMemberId,
      batchSize: 100,
      correlationId,
      costCapMicroUsd: 2_500_000,
      creditCapMilli: null,
      idempotencyKey,
      poolAsOfDateUtc: "2026-11-13",
      providerQuery: null,
      queryVariantCap: null,
      requestedMatchCount: 50,
      roleId,
      source: "exa_search",
      strategyId,
      versionId,
      versionLockVersion: BigInt(2),
    });
  });
});

describe("requestExaSourcingRun", () => {
  const request = Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    idempotencyKey,
    roleId,
    strategyId,
    versionId,
    versionLockVersion: BigInt(2),
  });

  it("owns the default dollar cap, batch size and match count", () => {
    expect(sourcingProposalRunSettings).toEqual({
      batchSize: 100,
      costCapMicroUsd: sourcingRunDefaultCostCapMicroUsd,
      creditCapMilli: null,
      providerQuery: null,
      queryVariantCap: null,
      requestedMatchCount: 50,
      source: "exa_search",
    });
    expect(sourcingRunDefaultCostCapMicroUsd).toBe(2_500_000);
    expect(Object.isFrozen(sourcingProposalRunSettings)).toBe(true);
  });

  it("takes the pool date from the clock, in UTC, at a day boundary", async () => {
    const requestSourcingRun = vi.fn().mockResolvedValue(created());
    await requestExaSourcingRun({ requestSourcingRun }, request, {
      now: () => new Date("2026-11-13T23:59:59.999-05:00"),
    });
    expect(requestSourcingRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ poolAsOfDateUtc: "2026-11-14" }),
    );

    await requestExaSourcingRun({ requestSourcingRun }, request, {
      now: () => new Date("2026-11-13T00:00:00.000Z"),
    });
    expect(requestSourcingRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ poolAsOfDateUtc: "2026-11-13" }),
    );
  });

  it("keeps a continuation's own pool date and parent run", async () => {
    const requestSourcingRun = vi.fn().mockResolvedValue(created());
    await requestExaSourcingRun(
      { requestSourcingRun },
      { ...request, parentRunId: runId, poolAsOfDateUtc: "2026-11-01" },
      clock,
    );
    expect(requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        parentRunId: runId,
        poolAsOfDateUtc: "2026-11-01",
      }),
    );
  });

  it("falls back to the clock for a lineage with no pinned date", async () => {
    const requestSourcingRun = vi.fn().mockResolvedValue(created());
    await requestExaSourcingRun(
      { requestSourcingRun },
      { ...request, parentRunId: runId, poolAsOfDateUtc: null },
      clock,
    );
    expect(requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({ poolAsOfDateUtc: "2026-11-13" }),
    );
  });

  it("sends no parent run for a fresh search", async () => {
    const requestSourcingRun = vi.fn().mockResolvedValue(created());
    await requestExaSourcingRun({ requestSourcingRun }, request, clock);
    expect(requestSourcingRun.mock.calls[0]?.[0]).not.toHaveProperty(
      "parentRunId",
    );
  });
});

describe("continueExaSourcingSearch", () => {
  const parentRunId = "12121212-1212-4212-8212-121212121212";
  const poolDate = "2026-11-10";
  const completedRun = (overrides: Readonly<Record<string, unknown>> = {}) =>
    Object.freeze({
      batchSize: 100,
      companyCreditsUsedMilli: 0,
      completedAt: new Date("2026-11-10T00:10:00.000Z"),
      costCapMicroUsd: 2_500_000,
      costMicroUsd: 1_000_000,
      createdAt: new Date("2026-11-10T00:00:00.000Z"),
      creditCapMilli: null,
      creditsKnown: false,
      creditsUsedMilli: null,
      failureCode: null,
      findMore: Object.freeze({ available: true, reason: "none" }),
      hiddenCount: 0,
      id: parentRunId,
      lineageKind: null,
      lineageScanPoolAsOfDate: poolDate,
      lineageScanVersionId: versionId,
      matchCount: 10,
      nearMissCount: 5,
      netNewCount: 15,
      notRecheckedCount: null,
      pageCount: 3,
      parentRunId: null,
      pendingJudgementCount: 0,
      poolTotalCount: 100,
      queryVariantCap: 25,
      recheckedCount: null,
      requestedMatchCount: 50,
      requirementPassCounts: Object.freeze([]),
      resultMatchCount: 10,
      resultNearMissCount: 5,
      returnedCount: 15,
      runNumber: 1,
      scannedCount: 100,
      source: "exa_search",
      status: "completed",
      stopReason: "target_reached",
      strategyVersionId: versionId,
      ...overrides,
    });
  const continuable = (overrides: Readonly<Record<string, unknown>> = {}) =>
    workspace({
      latestApprovedVersionId: versionId,
      latestRun: completedRun(),
      lockVersion: BigInt(3),
      ...overrides,
    });
  const continuation: ContinueExaSourcingSearchCommand = Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    idempotencyKey,
    parentRunId,
    roleId,
    strategyId,
  });
  const asContinuePort = (port: FakePort) =>
    port as unknown as ContinueExaSourcingSearchPort;
  const more = (
    port: FakePort,
    overrides: Partial<ContinueExaSourcingSearchCommand> = {},
  ) =>
    continueExaSourcingSearch(
      asContinuePort(port),
      { ...continuation, ...overrides },
      clock,
    );
  const refusal = (code: string) => ({
    error: { code, kind: "conflict" },
    ok: false,
  });

  it("requests a continuation of the newest completed search, under its lineage's pool date", async () => {
    const port = makePort();
    port.loadSourcingWorkspace.mockResolvedValue(continuable());

    const result = await more(port);

    expect(result).toEqual({
      ok: true,
      run: {
        companyId,
        jobId,
        outboxEventId,
        roleId,
        runId,
        runNumber: 1,
        wasReplayed: false,
      },
    });
    expect(port.loadSourcingWorkspace).toHaveBeenCalledWith(
      { actorAuthUserId, actorMemberId },
      roleId,
      strategyId,
    );
    expect(port.requestSourcingRun).toHaveBeenCalledTimes(1);
    expect(port.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
        idempotencyKey,
        parentRunId,
        poolAsOfDateUtc: poolDate,
        requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
        roleId,
        strategyId,
        versionId,
        versionLockVersion: BigInt(3),
      }),
    );
  });

  it("passes a workspace read refusal through unchanged and requests nothing", async () => {
    for (const [outcome, code] of [
      ["actor_forbidden", "sourcing_workspace_forbidden"],
      ["role_not_found", "sourcing_workspace_role_not_found"],
      ["thread_not_found", "sourcing_workspace_thread_not_found"],
    ] as const) {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue({ outcome });
      const result = await more(port);
      expect(result).toMatchObject({ error: { code }, ok: false });
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    }
  });

  it("has nothing to continue without an Exa run on the thread", async () => {
    for (const latestRun of [null, completedRun({ source: "crust_search" })]) {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(continuable({ latestRun }));
      expect(await more(port)).toEqual(
        refusal("sourcing_run_continuation_unavailable"),
      );
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    }
    const port = makePort();
    port.loadSourcingWorkspace.mockResolvedValue(
      continuable({ currentVersionId: null }),
    );
    expect(await more(port)).toEqual(
      refusal("sourcing_run_continuation_unavailable"),
    );
  });

  it("refuses a run that is not the newest, or has not completed, as a conflict", async () => {
    for (const latestRun of [
      completedRun({ id: "13131313-1313-4313-8313-131313131313" }),
      completedRun({ status: "running" }),
      completedRun({ status: "failed" }),
    ]) {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(continuable({ latestRun }));
      expect(await more(port)).toEqual(refusal("sourcing_run_conflict"));
      expect(port.requestSourcingRun).not.toHaveBeenCalled();
    }
  });

  it("leaves the approval and the pool to the request door when no version is expected", async () => {
    const port = makePort();
    port.loadSourcingWorkspace.mockResolvedValue(
      continuable({ latestApprovedVersionId: null }),
    );
    await more(port);
    expect(port.requestSourcingRun).toHaveBeenCalledTimes(1);
  });

  describe("with the version and lock a card showed", () => {
    const expected = { lockVersion: BigInt(3), versionId };

    it("continues when the thread is where the card left it", async () => {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(continuable());
      expect(await more(port, { expected })).toMatchObject({ ok: true });
    });

    it("refuses a thread whose version or lock has moved, as a conflict", async () => {
      for (const changed of [
        { currentVersionId: "14141414-1414-4414-8414-141414141414" },
        { lockVersion: BigInt(4) },
      ]) {
        const port = makePort();
        port.loadSourcingWorkspace.mockResolvedValue(continuable(changed));
        expect(await more(port, { expected })).toEqual(
          refusal("sourcing_run_conflict"),
        );
        expect(port.requestSourcingRun).not.toHaveBeenCalled();
      }
    });

    it("refuses a current version nobody approved", async () => {
      for (const latestApprovedVersionId of [
        null,
        "15151515-1515-4515-8515-151515151515",
      ]) {
        const port = makePort();
        port.loadSourcingWorkspace.mockResolvedValue(
          continuable({ latestApprovedVersionId }),
        );
        expect(await more(port, { expected })).toEqual(
          refusal("sourcing_strategy_not_approved"),
        );
        expect(port.requestSourcingRun).not.toHaveBeenCalled();
      }
    });
  });

  it("passes each of the door's refusals through as the command's own code", async () => {
    const doorOutcomes = {
      conflict: "sourcing_run_conflict",
      continuation_unavailable: "sourcing_run_continuation_unavailable",
      not_approved: "sourcing_strategy_not_approved",
      plan_exhausted: "sourcing_run_plan_exhausted",
      pool_changed: "sourcing_run_pool_changed",
      role_brain_not_approved: "role_brain_not_approved",
      role_locked: "role_locked",
      thread_archived: "sourcing_run_thread_archived",
    } as const;
    for (const [outcome, code] of Object.entries(doorOutcomes)) {
      const port = makePort();
      port.loadSourcingWorkspace.mockResolvedValue(continuable());
      port.requestSourcingRun.mockResolvedValue({ outcome });
      expect(await more(port)).toMatchObject({ error: { code }, ok: false });
    }
    const port = makePort();
    port.loadSourcingWorkspace.mockResolvedValue(continuable());
    port.requestSourcingRun.mockResolvedValue({
      blockingStrategyId: null,
      outcome: "run_active",
    });
    expect(await more(port)).toMatchObject({
      error: { code: "run_active" },
      ok: false,
    });
  });

  it("lets the door's own idempotency answer a replay", async () => {
    const port = makePort();
    port.loadSourcingWorkspace.mockResolvedValue(continuable());
    port.requestSourcingRun.mockResolvedValue(
      created({ outboxEventId: null, wasReplayed: true }),
    );
    expect(await more(port)).toMatchObject({
      ok: true,
      run: { runId, wasReplayed: true },
    });
  });
});
