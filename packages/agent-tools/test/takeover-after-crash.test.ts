import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  approveAndRunSourcingProposal,
  continueExaSourcingSearch,
  sourcingProposalRunSettings,
  type AgentProposalCardPort,
  type AgentProposedActionState,
  type ApproveAndRunSourcingProposalOutcome,
  type ArchiveRoleResult,
  type RoleActivationPort,
  type ContinueExaSourcingSearchResult,
  type FindRequestedSourcingRunResult,
  type RequestedSourcingRun,
} from "@provena/application";
import { emptySourcingBrief } from "@provena/contracts";
import type {
  AgentProposalConfirmationPort,
  BeginAgentProposedActionResult,
  SettleAgentProposedActionCommand,
} from "@provena/application/agent-proposal-confirmation";

import {
  executeProposedAction,
  type ExecuteProposedActionInput,
  type ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids, recordingAuditContext } from "./support.ts";

vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  approveAndRunSourcingProposal: vi.fn(),
  continueExaSourcingSearch: vi.fn(),
}));

const command = vi.mocked(approveAndRunSourcingProposal);
const continuation = vi.mocked(continueExaSourcingSearch);

const proposalId = "00000000-0000-4000-8000-0000000000f1";
const strategyId = "00000000-0000-4000-8000-0000000000f2";
const versionId = "00000000-0000-4000-8000-0000000000f3";
const sha = "e".repeat(64);
const confirmedAt = new Date("2026-11-13T10:00:00.000Z");
const firstKey = "00000000-0000-4000-8000-0000000000f4";
const takeoverKey = "00000000-0000-4000-8000-0000000000f5";

const briefId = "00000000-0000-4000-8000-0000000000fa";
const conversationId = "00000000-0000-4000-8000-0000000000f6";

const payload = {
  batchSize: sourcingProposalRunSettings.batchSize,
  briefId,
  briefVersionNumber: 2,
  conversationId,
  costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
  expectedLockVersion: "7",
  requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
  roleId: ids.roleA,
  source: "exa_search",
  strategyId,
  versionId,
} as const;

const findMorePayload = {
  ...payload,
  parentRunId: "00000000-0000-4000-8000-0000000000fb",
} as const;

const state: AgentProposedActionState = {
  canConfirm: true,
  conversationId: "00000000-0000-4000-8000-0000000000f6",
  excludedItemKeys: [],
  expiresAt: new Date("2026-11-13T10:30:00.000Z"),
  items: [],
  lockVersion: "0",
  outcomeCode: null,
  payloadSha256: sha,
  proposalId,
  result: null,
  serverNow: confirmedAt,
  status: "pending",
  tier: "spend",
  toolName: "sourcing_propose_search",
  toolVersion: 1,
};

const begun: Extract<BeginAgentProposedActionResult, { outcome: "begun" }> = {
  confirmedAt,
  outcome: "begun",
  payload,
  toolName: "sourcing_propose_search",
  toolVersion: 1,
};

const run: RequestedSourcingRun = {
  companyId: ids.companyA,
  jobId: "00000000-0000-4000-8000-0000000000f7",
  outboxEventId: "00000000-0000-4000-8000-0000000000f8",
  roleId: ids.roleA,
  runId: "00000000-0000-4000-8000-0000000000f9",
  runNumber: 4,
  wasReplayed: false,
};

const landed = {
  activation: "not_needed",
  approval: "already_approved",
} as const;

/**
 * What the world did between the first attempt and the takeover, as the
 * approve-and-run command and the run door would answer it. Each one refuses
 * the repeat before their own idempotency answer.
 */
const drifts = {
  "a newer strategy version": {
    code: "not_current_version",
    outcome: "precheck_refused",
  },
  "an archived thread": {
    error: { code: "sourcing_run_thread_archived", kind: "conflict" },
    landed,
    outcome: "run_refused",
  },
  "a Role Brain that is no longer approved": {
    code: "role_brain_not_approved",
    outcome: "precheck_refused",
  },
  "a pool date past its window": {
    error: { code: "sourcing_run_conflict", kind: "conflict" },
    landed,
    outcome: "run_refused",
  },
  "an idempotency key past its 24 hours": {
    error: { code: "sourcing_run_conflict", kind: "conflict" },
    landed,
    outcome: "run_refused",
  },
} as const satisfies Record<string, ApproveAndRunSourcingProposalOutcome>;

/** A proposal and a database as far as a confirmation can tell them apart. */
function world(
  tool:
    | "sourcing_find_more"
    | "sourcing_propose_search" = "sourcing_propose_search",
  searchVersion: 1 | 2 = 2,
) {
  // Find more is still at version 1; the search proposal moved to 2 with its
  // prompt card, and a proposal drawn at version 1 is still run.
  const toolVersion = tool === "sourcing_find_more" ? 1 : searchVersion;
  const proposal: AgentProposedActionState = {
    ...state,
    toolName: tool,
    toolVersion,
  };
  const begin: Extract<BeginAgentProposedActionResult, { outcome: "begun" }> = {
    ...begun,
    payload: tool === "sourcing_find_more" ? findMorePayload : payload,
    toolName: tool,
    toolVersion,
  };
  let started: RequestedSourcingRun | null = null;
  const settles: SettleAgentProposedActionCommand[] = [];
  const settleFails = { next: false };
  const findRequestedSourcingRun = vi.fn(
    async (): Promise<FindRequestedSourcingRunResult> =>
      started === null
        ? { outcome: "not_found" }
        : {
            outcome: "found",
            run: { ...started, outboxEventId: null, wasReplayed: true },
          },
  );
  const loadAgentSourcingBrief = vi.fn(async () => ({
    outcome: "loaded" as const,
    record: {
      briefId,
      briefJson: emptySourcingBrief(null),
      createdAt: confirmedAt,
      source: "agent" as const,
      versionNumber: 2,
    },
  }));
  const ports = {
    findRequestedSourcingRun,
    loadAgentSourcingBrief,
  } as unknown as ProposalExecutorPorts;
  const dependencies = {
    auditContext: recordingAuditContext().port,
    card: {
      loadAgentProposedAction: async () =>
        ({ outcome: "loaded", proposal }) as const,
    } as Pick<AgentProposalCardPort, "loadAgentProposedAction">,
    confirmation: {
      beginAgentProposedAction: async () => begin,
      loadAgentProposedActionOrigin: async () =>
        ({
          origin: {
            conversationId: state.conversationId,
            toolCallId: "00000000-0000-4000-8000-0000000000fb",
            turnId: "00000000-0000-4000-8000-0000000000fc",
          },
          outcome: "loaded",
        }) as const,
      settleAgentProposedAction: async (settle) => {
        if (settleFails.next) throw new Error("connection lost");
        settles.push(settle);
        return { outcome: "settled", status: settle.status } as const;
      },
    } satisfies AgentProposalConfirmationPort,
    ports,
  };
  const click = (confirmKey: string) =>
    executeProposedAction(dependencies, {
      actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
      confirmKey,
      correlationId: "00000000-0000-4000-8000-0000000000fa",
      excludedItemKeys: [],
      expectedPayloadSha256: sha,
      openGates: ["exa_search"],
      proposalId,
    } satisfies ExecuteProposedActionInput);
  return {
    click,
    findRequestedSourcingRun,
    settleFails,
    settles,
    /** The first attempt's command started the search, as the run door does. */
    startRun: () => {
      started = run;
      return { landed, outcome: "run_requested", run } as const;
    },
    /** The same, as the Find more continuation answers it. */
    startContinuation: (): ContinueExaSourcingSearchResult => {
      started = run;
      return { ok: true, run };
    },
  };
}

beforeEach(() => {
  command.mockReset();
  continuation.mockReset();
});

describe("a takeover after a first confirmation that already started the search", () => {
  it.each(Object.keys(drifts) as (keyof typeof drifts)[])(
    "settles executed and replayed with the first attempt's run, though the world now has %s",
    async (drift) => {
      const fixture = world();
      // First click: the run is requested, then the connection is lost before
      // the proposal is settled, so it stays held.
      command.mockImplementationOnce(async () => fixture.startRun());
      fixture.settleFails.next = true;
      expect(await fixture.click(firstKey)).toEqual({
        outcome: "unavailable",
      });
      expect(fixture.settles).toEqual([]);
      fixture.settleFails.next = false;

      // The lease passes and the world moves on: the command would now refuse.
      command.mockResolvedValue(drifts[drift]);
      const takeover = await fixture.click(takeoverKey);

      expect(takeover).toEqual({
        outboxEventId: null,
        outcome: "executed",
        outcomeCode: "run_requested",
        result: {
          jobId: run.jobId,
          runId: run.runId,
          runNumber: 4,
          wasReplayed: true,
        },
      });
      expect(fixture.settles).toEqual([
        expect.objectContaining({
          confirmKey: takeoverKey,
          outcomeCode: "run_requested",
          result: {
            jobId: run.jobId,
            runId: run.runId,
            runNumber: 4,
            wasReplayed: true,
          },
          status: "executed",
        }),
      ]);
      expect(command).toHaveBeenCalledTimes(1);
    },
  );

  it("takes over a proposal drawn at version 1 and settles it with the first attempt's run", async () => {
    const fixture = world("sourcing_propose_search", 1);
    command.mockImplementationOnce(async () => fixture.startRun());
    fixture.settleFails.next = true;
    expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });
    fixture.settleFails.next = false;

    command.mockResolvedValue(
      drifts[Object.keys(drifts)[0] as keyof typeof drifts],
    );
    expect(await fixture.click(takeoverKey)).toMatchObject({
      outcome: "executed",
      outcomeCode: "run_requested",
    });
    expect(fixture.settles).toEqual([
      expect.objectContaining({ confirmKey: takeoverKey, status: "executed" }),
    ]);
  });

  it("never settles failed or stale while the run exists, for any refusal the command can give", async () => {
    for (const refusal of Object.values(drifts)) {
      const fixture = world();
      command.mockReset();
      command.mockImplementationOnce(async () => fixture.startRun());
      fixture.settleFails.next = true;
      await fixture.click(firstKey);
      fixture.settleFails.next = false;
      command.mockResolvedValue(refusal);

      await fixture.click(takeoverKey);

      expect(fixture.settles.map(({ status }) => status)).toEqual(["executed"]);
    }
  });
});

describe("a takeover after a first confirmation that started nothing", () => {
  it.each([
    ["a newer strategy version", "stale", "not_current_version"],
    [
      "a Role Brain that is no longer approved",
      "failed",
      "role_brain_not_approved",
    ],
    ["an archived thread", "failed", "thread_archived"],
  ] as const)(
    "still settles %s as %s, because no run exists",
    async (drift, status, outcomeCode) => {
      const fixture = world();
      // First click: the command throws before it wrote anything.
      command.mockRejectedValueOnce(new Error("connection lost"));
      expect(await fixture.click(firstKey)).toEqual({
        outcome: "unavailable",
      });

      command.mockResolvedValue(drifts[drift]);
      const takeover = await fixture.click(takeoverKey);

      expect(takeover).toEqual({
        outboxEventId: null,
        outcome: status,
        outcomeCode,
        result: null,
      });
      expect(fixture.settles.map((settle) => settle.status)).toEqual([status]);
    },
  );

  it("confirms a pending proposal drawn at version 1 and starts the run", async () => {
    const fixture = world("sourcing_propose_search", 1);
    command.mockImplementation(async () => fixture.startRun());
    expect(await fixture.click(firstKey)).toMatchObject({
      outcome: "executed",
      outcomeCode: "run_requested",
    });
    expect(command).toHaveBeenCalledTimes(1);
  });

  it("starts the run on the takeover when the world is unchanged", async () => {
    const fixture = world();
    command.mockRejectedValueOnce(new Error("connection lost"));
    await fixture.click(firstKey);
    command.mockImplementationOnce(async () => fixture.startRun());

    expect(await fixture.click(takeoverKey)).toMatchObject({
      outcome: "executed",
      result: expect.objectContaining({ runId: run.runId }),
    });
    expect(fixture.settles.map((settle) => settle.status)).toEqual([
      "executed",
    ]);
  });
});

describe("a takeover whose lookup cannot answer", () => {
  it("settles nothing and leaves the proposal held", async () => {
    const fixture = world();
    fixture.findRequestedSourcingRun.mockRejectedValueOnce(
      new Error("connection lost"),
    );
    command.mockResolvedValue(drifts["an archived thread"]);

    expect(await fixture.click(takeoverKey)).toEqual({
      outcome: "unavailable",
    });
    expect(fixture.settles).toEqual([]);
    expect(command).not.toHaveBeenCalled();
  });
});

/**
 * What the world did between the first Find more attempt and the takeover, as
 * the continuation command would answer it. Each refuses the repeat before the
 * run door's own idempotency answer.
 */
const continuationDrifts = {
  "a newer strategy version": {
    error: { code: "sourcing_run_conflict", kind: "conflict" },
    ok: false,
  },
  "a version that is no longer approved": {
    error: { code: "sourcing_strategy_not_approved", kind: "conflict" },
    ok: false,
  },
  "an archived thread": {
    error: { code: "sourcing_run_thread_archived", kind: "conflict" },
    ok: false,
  },
  "a plan with no search left": {
    error: { code: "sourcing_run_plan_exhausted", kind: "conflict" },
    ok: false,
  },
  "a pool that changed": {
    error: { code: "sourcing_run_pool_changed", kind: "conflict" },
    ok: false,
  },
} as const satisfies Record<string, ContinueExaSourcingSearchResult>;

describe("a takeover after a first Find more confirmation", () => {
  it.each(
    Object.keys(continuationDrifts) as (keyof typeof continuationDrifts)[],
  )(
    "settles executed and replayed with the first attempt's run, though the world now has %s",
    async (drift) => {
      const fixture = world("sourcing_find_more");
      continuation.mockImplementationOnce(async () =>
        fixture.startContinuation(),
      );
      fixture.settleFails.next = true;
      expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });
      fixture.settleFails.next = false;

      continuation.mockResolvedValue(continuationDrifts[drift]);
      expect(await fixture.click(takeoverKey)).toEqual({
        outboxEventId: null,
        outcome: "executed",
        outcomeCode: "run_requested",
        result: {
          jobId: run.jobId,
          runId: run.runId,
          runNumber: 4,
          wasReplayed: true,
        },
      });
      expect(fixture.settles.map(({ status }) => status)).toEqual(["executed"]);
      expect(continuation).toHaveBeenCalledTimes(1);
    },
  );

  it("never settles it stale or failed while its run exists, even when the repeat is refused for another search", async () => {
    const fixture = world("sourcing_find_more");
    continuation.mockImplementationOnce(async () =>
      fixture.startContinuation(),
    );
    fixture.settleFails.next = true;
    await fixture.click(firstKey);
    fixture.settleFails.next = false;
    continuation.mockResolvedValue({
      error: { code: "run_active", kind: "conflict" },
      ok: false,
    });

    await fixture.click(takeoverKey);

    expect(fixture.settles.map(({ status }) => status)).toEqual(["executed"]);
  });

  it.each([
    ["a newer strategy version", "stale", "sourcing_run_conflict"],
    ["an archived thread", "failed", "thread_archived"],
    ["a plan with no search left", "failed", "plan_exhausted"],
  ] as const)(
    "still settles %s as %s, because no run exists",
    async (drift, status, outcomeCode) => {
      const fixture = world("sourcing_find_more");
      continuation.mockRejectedValueOnce(new Error("connection lost"));
      expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });

      continuation.mockResolvedValue(continuationDrifts[drift]);
      expect(await fixture.click(takeoverKey)).toEqual({
        outboxEventId: null,
        outcome: status,
        outcomeCode,
        result: null,
      });
      expect(fixture.settles.map((settle) => settle.status)).toEqual([status]);
    },
  );
});

const activationPayload = {
  expectedRoleBrainVersionId: "00000000-0000-4000-8000-0000000000e1",
  expectedRoleLockVersion: "6",
  reviewedTimeZone: "America/Toronto",
  roleId: ids.roleA,
} as const;
const activatedAt = new Date("2026-11-16T12:00:00.000Z");

/**
 * A confirmation of a Role status proposal over a database that applies the
 * change once. The activation door answers a repeat of its key `replayed`, the
 * archive door answers `already_archived`, and each refuses a Role that has moved
 * on only for a key it has not seen.
 */
function roleWorld(tool: "roles_propose_activation" | "roles_propose_archive") {
  const proposal: AgentProposedActionState = {
    ...state,
    tier: "hard_to_undo",
    toolName: tool,
  };
  const begin: Extract<BeginAgentProposedActionResult, { outcome: "begun" }> = {
    ...begun,
    payload:
      tool === "roles_propose_activation"
        ? activationPayload
        : { roleId: ids.roleA },
    toolName: tool,
  };
  let applied = false;
  const settles: SettleAgentProposedActionCommand[] = [];
  const settleFails = { next: false };
  const activateRole = vi.fn(
    async (): ReturnType<RoleActivationPort["activateRole"]> => {
      const outcome = applied ? "replayed" : "activated";
      applied = true;
      return {
        activatedAt,
        outcome,
        roleId: ids.roleA,
        roleLockVersion: BigInt(7),
      };
    },
  );
  const archiveRole = vi.fn(async (): Promise<ArchiveRoleResult> => {
    const result: ArchiveRoleResult = applied
      ? { outcome: "already_archived" }
      : { outcome: "archived", releasedInboxCount: 2 };
    applied = true;
    return result;
  });
  const ports = {
    activateRole,
    archiveRole,
  } as unknown as ProposalExecutorPorts;
  const dependencies = {
    auditContext: recordingAuditContext().port,
    card: {
      loadAgentProposedAction: async () =>
        ({ outcome: "loaded", proposal }) as const,
    } as Pick<AgentProposalCardPort, "loadAgentProposedAction">,
    confirmation: {
      beginAgentProposedAction: async () => begin,
      loadAgentProposedActionOrigin: async () =>
        ({
          origin: {
            conversationId: state.conversationId,
            toolCallId: "00000000-0000-4000-8000-0000000000fb",
            turnId: "00000000-0000-4000-8000-0000000000fc",
          },
          outcome: "loaded",
        }) as const,
      settleAgentProposedAction: async (settle) => {
        if (settleFails.next) throw new Error("connection lost");
        settles.push(settle);
        return { outcome: "settled", status: settle.status } as const;
      },
    } satisfies AgentProposalConfirmationPort,
    ports,
  };
  const click = (confirmKey: string) =>
    executeProposedAction(dependencies, {
      actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
      confirmKey,
      correlationId: "00000000-0000-4000-8000-0000000000fa",
      excludedItemKeys: [],
      expectedPayloadSha256: sha,
      openGates: [],
      proposalId,
    } satisfies ExecuteProposedActionInput);
  return { activateRole, archiveRole, click, settleFails, settles };
}

describe("a takeover after a first confirmation that already activated the Role", () => {
  it("settles executed from the door's replay, not refused because the Role is no longer a draft", async () => {
    const fixture = roleWorld("roles_propose_activation");
    // First click: the Role is activated, then the connection is lost before
    // the proposal is settled, so it stays held.
    fixture.settleFails.next = true;
    expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });
    expect(fixture.settles).toEqual([]);
    fixture.settleFails.next = false;

    expect(await fixture.click(takeoverKey)).toEqual({
      outboxEventId: null,
      outcome: "executed",
      outcomeCode: "role_activated",
      result: {
        activatedAt: activatedAt.toISOString(),
        roleId: ids.roleA,
        roleLockVersion: "7",
      },
    });
    expect(fixture.settles.map(({ status }) => status)).toEqual(["executed"]);
    expect(fixture.activateRole).toHaveBeenCalledTimes(2);
    for (const [command] of fixture.activateRole.mock.calls as unknown as [
      { idempotencyKey: string },
    ][]) {
      expect(command.idempotencyKey).toBe(proposalId);
    }
  });

  it("settles nothing and leaves the proposal held when the door cannot answer", async () => {
    const fixture = roleWorld("roles_propose_activation");
    fixture.activateRole.mockRejectedValueOnce(new Error("connection lost"));

    expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });
    expect(fixture.settles).toEqual([]);
  });

  it("settles stale when the Role changed after the card was drawn", async () => {
    const fixture = roleWorld("roles_propose_activation");
    fixture.activateRole.mockResolvedValueOnce({
      activatedAt: null,
      outcome: "conflict",
      roleId: null,
      roleLockVersion: null,
    });

    expect(await fixture.click(firstKey)).toEqual({
      outboxEventId: null,
      outcome: "stale",
      outcomeCode: "role_changed",
      result: null,
    });
    expect(fixture.settles.map(({ status }) => status)).toEqual(["stale"]);
  });

  it("settles a Role that is already active failed, saying it is not a draft", async () => {
    const fixture = roleWorld("roles_propose_activation");
    fixture.activateRole.mockResolvedValueOnce({
      activatedAt: null,
      outcome: "role_inactive",
      roleId: null,
      roleLockVersion: null,
    });

    expect(await fixture.click(firstKey)).toEqual({
      outboxEventId: null,
      outcome: "failed",
      outcomeCode: "role_not_draft",
      result: null,
    });
  });
});

describe("a takeover after a first confirmation that already archived the Role", () => {
  it("settles executed under its own code, not refused because the Role is archived", async () => {
    const fixture = roleWorld("roles_propose_archive");
    fixture.settleFails.next = true;
    expect(await fixture.click(firstKey)).toEqual({ outcome: "unavailable" });
    expect(fixture.settles).toEqual([]);
    fixture.settleFails.next = false;

    expect(await fixture.click(takeoverKey)).toEqual({
      outboxEventId: null,
      outcome: "executed",
      outcomeCode: "role_already_archived",
      result: { roleId: ids.roleA },
    });
    expect(fixture.settles.map(({ status }) => status)).toEqual(["executed"]);
  });

  it("settles an archive that ran once as executed with the mailboxes it released", async () => {
    const fixture = roleWorld("roles_propose_archive");

    expect(await fixture.click(firstKey)).toEqual({
      outboxEventId: null,
      outcome: "executed",
      outcomeCode: "role_archived",
      result: { releasedInboxCount: 2, roleId: ids.roleA },
    });
  });

  it.each(["outreach_in_flight", "intro_send_in_flight"] as const)(
    "settles %s failed so the Member can try again once it settles",
    async (outcome) => {
      const fixture = roleWorld("roles_propose_archive");
      fixture.archiveRole.mockResolvedValueOnce({ outcome });

      expect(await fixture.click(firstKey)).toEqual({
        outboxEventId: null,
        outcome: "failed",
        outcomeCode: outcome,
        result: null,
      });
    },
  );
});
