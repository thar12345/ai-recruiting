import { describe, expect, it, vi } from "vitest";

import {
  agentProposedActionLimits,
  createAgentProposedAction,
  dismissAgentProposedAction,
  loadAgentProposedAction,
  proposalConfirmTiers,
  proposedActionStatuses,
  type CreateAgentProposedActionCommand,
  type DismissAgentProposedActionCommand,
} from "../src/index.ts";
import {
  beginAgentProposedAction,
  loadAgentProposedActionOrigin,
  settleAgentProposedAction,
  type BeginAgentProposedActionCommand,
  type SettleAgentProposedActionCommand,
} from "../src/agent-proposal-confirmation.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const sentinel = { outcome: "sentinel" } as never;
const invalid = { outcome: "invalid_request" };
const sha = "a".repeat(64);

function call() {
  return vi.fn().mockResolvedValue(sentinel);
}

const create: CreateAgentProposedActionCommand = {
  ...actor,
  bindingsJson: [{ resourceId: id(9), resourceType: "strategy_version" }],
  displayJson: { title: "Run the search" },
  payloadJson: { roleId: id(8) },
  runnerToken: id(4),
  tier: "spend",
  toolCallId: id(5),
  turnId: id(3),
};

const begin: BeginAgentProposedActionCommand = {
  ...actor,
  confirmKey: id(6),
  excludedItemKeys: [],
  expectedPayloadSha256: sha,
  proposalId: id(7),
};

const settle: SettleAgentProposedActionCommand = {
  ...actor,
  confirmKey: id(6),
  correlationId: id(10),
  outcomeCode: "run_requested",
  proposalId: id(7),
  result: { runId: id(11) },
  status: "executed",
};

const dismiss: DismissAgentProposedActionCommand = {
  ...actor,
  correlationId: id(10),
  expectedLockVersion: "0",
  proposalId: id(7),
};

describe("the proposed action vocabulary", () => {
  it("keeps the statuses and confirm tiers the database checks", () => {
    expect(proposedActionStatuses).toEqual([
      "pending",
      "confirming",
      "executed",
      "partially_executed",
      "failed",
      "stale",
      "expired",
      "dismissed",
      "cancelled",
    ]);
    expect(proposalConfirmTiers).toEqual([
      "spend",
      "reach_people",
      "hard_to_undo",
      "candidate_decision",
    ]);
    expect(agentProposedActionLimits).toMatchObject({
      confirmLeaseSeconds: 60,
      lifetimeMinutes: 30,
    });
  });
});

describe("createAgentProposedAction", () => {
  it("passes a well-formed proposal, with a batch's unique items, to the port", async () => {
    const port = call();
    const batch = {
      ...create,
      payloadJson: { items: [{ key: "a" }, { key: "b-2" }], roleId: id(8) },
    };
    await expect(
      createAgentProposedAction({ createAgentProposedAction: port }, batch),
    ).resolves.toBe(sentinel);
    expect(port).toHaveBeenCalledWith(batch);
  });

  it("refuses a malformed proposal before the port", async () => {
    const port = call();
    const ports = { createAgentProposedAction: port };
    const refused = await Promise.all([
      createAgentProposedAction(ports, { ...create, tier: "read" as never }),
      createAgentProposedAction(ports, { ...create, turnId: "turn" }),
      createAgentProposedAction(ports, { ...create, runnerToken: "token" }),
      createAgentProposedAction(ports, { ...create, toolCallId: "call" }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: [] as never,
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { pad: "a".repeat(70_000) },
      }),
      createAgentProposedAction(ports, {
        ...create,
        displayJson: { pad: "a".repeat(17_000) },
      }),
      createAgentProposedAction(ports, {
        ...create,
        bindingsJson: Array.from({ length: 21 }, () => ({})),
      }),
      createAgentProposedAction(ports, {
        ...create,
        bindingsJson: [1] as never,
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { items: [] },
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { items: [{ key: "a" }, { key: "a" }] },
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { items: [{ key: "Not A Key" }] },
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { items: [{ label: "no key" }] },
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { items: "a" },
      }),
      createAgentProposedAction(ports, {
        ...create,
        payloadJson: { text: "bad\u0000text" },
      }),
    ]);
    expect(refused).toEqual(Array.from({ length: 15 }, () => invalid));
    expect(port).not.toHaveBeenCalled();
  });
});

describe("beginAgentProposedAction", () => {
  it("passes a well-formed click to the port", async () => {
    const port = call();
    const withItems = { ...begin, excludedItemKeys: ["a", "b-2"] };
    await expect(
      beginAgentProposedAction({ beginAgentProposedAction: port }, withItems),
    ).resolves.toBe(sentinel);
    expect(port).toHaveBeenCalledWith(withItems);
  });

  it("refuses a click that cannot be one, before the port", async () => {
    const port = call();
    const ports = { beginAgentProposedAction: port };
    const refused = await Promise.all([
      beginAgentProposedAction(ports, { ...begin, proposalId: "p" }),
      beginAgentProposedAction(ports, { ...begin, confirmKey: "k" }),
      beginAgentProposedAction(ports, {
        ...begin,
        expectedPayloadSha256: "ABC",
      }),
      beginAgentProposedAction(ports, {
        ...begin,
        expectedPayloadSha256: "A".repeat(64),
      }),
      beginAgentProposedAction(ports, {
        ...begin,
        excludedItemKeys: ["a", "a"],
      }),
      beginAgentProposedAction(ports, {
        ...begin,
        excludedItemKeys: ["Bad Key"],
      }),
      beginAgentProposedAction(ports, {
        ...begin,
        excludedItemKeys: Array.from({ length: 101 }, (_, n) => `k${n}`),
      }),
      beginAgentProposedAction(ports, {
        ...begin,
        actorMemberId: "member",
      }),
    ]);
    expect(refused).toEqual(Array.from({ length: 8 }, () => invalid));
    expect(port).not.toHaveBeenCalled();
  });
});

describe("loadAgentProposedActionOrigin", () => {
  it("passes a well-formed read to the port and refuses the rest before it", async () => {
    const port = call();
    const ports = { loadAgentProposedActionOrigin: port };
    const read = { ...actor, proposalId: id(7) };
    await expect(loadAgentProposedActionOrigin(ports, read)).resolves.toBe(
      sentinel,
    );
    expect(port).toHaveBeenCalledWith(read);
    const refused = await Promise.all([
      loadAgentProposedActionOrigin(ports, { ...read, proposalId: "p" }),
      loadAgentProposedActionOrigin(ports, {
        ...read,
        actorMemberId: "member",
      }),
    ]);
    expect(refused).toEqual([invalid, invalid]);
    expect(port).toHaveBeenCalledOnce();
  });
});

describe("settleAgentProposedAction", () => {
  it("passes an end state, with or without a result, to the port", async () => {
    const port = call();
    const ports = { settleAgentProposedAction: port };
    await settleAgentProposedAction(ports, settle);
    await settleAgentProposedAction(ports, {
      ...settle,
      result: null,
      status: "stale",
    });
    expect(port).toHaveBeenCalledTimes(2);
  });

  it("refuses a status that is not an end state, a bad code or an oversized result", async () => {
    const port = call();
    const ports = { settleAgentProposedAction: port };
    const refused = await Promise.all([
      settleAgentProposedAction(ports, {
        ...settle,
        status: "pending" as never,
      }),
      settleAgentProposedAction(ports, {
        ...settle,
        status: "dismissed" as never,
      }),
      settleAgentProposedAction(ports, {
        ...settle,
        outcomeCode: "Run Requested",
      }),
      settleAgentProposedAction(ports, {
        ...settle,
        result: { pad: "a".repeat(9_000) },
      }),
      settleAgentProposedAction(ports, {
        ...settle,
        result: [] as never,
      }),
      settleAgentProposedAction(ports, { ...settle, confirmKey: "k" }),
      settleAgentProposedAction(ports, { ...settle, correlationId: "c" }),
    ]);
    expect(refused).toEqual(Array.from({ length: 7 }, () => invalid));
    expect(port).not.toHaveBeenCalled();
  });
});

describe("loadAgentProposedAction and dismissAgentProposedAction", () => {
  it("pass well-formed commands to the port", async () => {
    const load = call();
    const remove = call();
    await loadAgentProposedAction(
      { loadAgentProposedAction: load },
      { ...actor, proposalId: id(7) },
    );
    await dismissAgentProposedAction(
      { dismissAgentProposedAction: remove },
      dismiss,
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(dismiss);
  });

  it("refuse a malformed proposal id, correlation id or lock version", async () => {
    const load = call();
    const remove = call();
    const refused = await Promise.all([
      loadAgentProposedAction(
        { loadAgentProposedAction: load },
        { ...actor, proposalId: "p" },
      ),
      dismissAgentProposedAction(
        { dismissAgentProposedAction: remove },
        { ...dismiss, proposalId: "p" },
      ),
      dismissAgentProposedAction(
        { dismissAgentProposedAction: remove },
        { ...dismiss, correlationId: "c" },
      ),
      dismissAgentProposedAction(
        { dismissAgentProposedAction: remove },
        { ...dismiss, expectedLockVersion: "-1" },
      ),
      dismissAgentProposedAction(
        { dismissAgentProposedAction: remove },
        { ...dismiss, expectedLockVersion: "01" },
      ),
    ]);
    expect(refused).toEqual(Array.from({ length: 5 }, () => invalid));
    expect(load).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
