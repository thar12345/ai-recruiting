import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingRoleBrainSuggestionSweepBatch,
  loadAutonomousSourcingRoleBrainSuggestions,
  raiseAutonomousSourcingRoleBrainSuggestions,
  resolveAutonomousSourcingRoleBrainSuggestion,
  type AutonomousSourcingRoleBrainSuggestionsPort,
  type AutonomousSourcingRoleBrainSuggestionsView,
  type AutonomousSourcingRoleBrainSuggestionsWorkerPort,
  type ResolveAutonomousSourcingRoleBrainSuggestionCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const roleId = id(10);
const correlationId = id(900);

const emptyView: AutonomousSourcingRoleBrainSuggestionsView = {
  open: [],
  recent: [],
  roleBrain: {
    approvedVersionId: id(30),
    approvedVersionNumber: 2,
    editPending: false,
  },
  threshold: 5,
};

const command = (
  overrides: Partial<ResolveAutonomousSourcingRoleBrainSuggestionCommand> = {},
): ResolveAutonomousSourcingRoleBrainSuggestionCommand => ({
  ...actor,
  correlationId,
  expectedLockVersion: BigInt(0),
  idempotencyKey: id(800),
  resolution: "dismissed",
  roleId,
  suggestionId: id(20),
  ...overrides,
});

function webPort(
  resolve: AutonomousSourcingRoleBrainSuggestionsPort["resolveAutonomousSourcingRoleBrainSuggestion"],
): AutonomousSourcingRoleBrainSuggestionsPort & {
  loadAutonomousSourcingRoleBrainSuggestions: ReturnType<typeof vi.fn>;
  resolveAutonomousSourcingRoleBrainSuggestion: ReturnType<typeof vi.fn>;
} {
  return {
    loadAutonomousSourcingRoleBrainSuggestions: vi.fn(async () => ({
      outcome: "loaded" as const,
      view: emptyView,
    })),
    resolveAutonomousSourcingRoleBrainSuggestion: vi.fn(resolve),
  };
}

describe("loadAutonomousSourcingRoleBrainSuggestions", () => {
  it("asks the port for the Member's Role and returns its answer as it is", async () => {
    const port = webPort(async () => {
      throw new Error("not called");
    });
    await expect(
      loadAutonomousSourcingRoleBrainSuggestions(port, actor, roleId),
    ).resolves.toEqual({ outcome: "loaded", view: emptyView });
    expect(
      port.loadAutonomousSourcingRoleBrainSuggestions,
    ).toHaveBeenCalledWith(actor, roleId);
  });
});

describe("resolveAutonomousSourcingRoleBrainSuggestion", () => {
  it("sends a dismissal to the port and returns what it answered", async () => {
    const port = webPort(async () => ({
      lockVersion: BigInt(1),
      outcome: "resolved" as const,
      status: "dismissed" as const,
      wasReplayed: false,
    }));
    await expect(
      resolveAutonomousSourcingRoleBrainSuggestion(port, command()),
    ).resolves.toEqual({
      lockVersion: BigInt(1),
      outcome: "resolved",
      status: "dismissed",
      wasReplayed: false,
    });
    expect(
      port.resolveAutonomousSourcingRoleBrainSuggestion,
    ).toHaveBeenCalledWith(command());
  });

  it("sends Mark done the same way", async () => {
    const port = webPort(async () => ({
      lockVersion: BigInt(1),
      outcome: "resolved" as const,
      status: "done" as const,
      wasReplayed: false,
    }));
    await resolveAutonomousSourcingRoleBrainSuggestion(
      port,
      command({ resolution: "done" }),
    );
    expect(
      port.resolveAutonomousSourcingRoleBrainSuggestion.mock.calls[0]![0],
    ).toMatchObject({ resolution: "done" });
  });

  it.each([
    ["resolved", "dismissed", false],
    ["replayed", "dismissed", true],
    ["already_resolved", "done", false],
    ["stale", "open", false],
    ["out_of_date", "out_of_date", false],
  ] as const)(
    "passes %s through with the status it found",
    async (outcome, status, wasReplayed) => {
      const port = webPort(async () => ({
        lockVersion: BigInt(3),
        outcome,
        status,
        wasReplayed,
      }));
      await expect(
        resolveAutonomousSourcingRoleBrainSuggestion(port, command()),
      ).resolves.toEqual({
        lockVersion: BigInt(3),
        outcome,
        status,
        wasReplayed,
      });
    },
  );

  it.each([
    "not_found",
    "role_not_found",
    "idempotency_conflict",
    "actor_forbidden",
    "invalid_request",
  ] as const)("passes %s through with no state", async (outcome) => {
    const port = webPort(async () => ({
      lockVersion: null,
      outcome,
      status: null,
      wasReplayed: false,
    }));
    await expect(
      resolveAutonomousSourcingRoleBrainSuggestion(port, command()),
    ).resolves.toEqual({
      lockVersion: null,
      outcome,
      status: null,
      wasReplayed: false,
    });
  });

  it("refuses any other resolution without asking the database", async () => {
    const port = webPort(async () => {
      throw new Error("not called");
    });
    for (const resolution of ["open", "out_of_date", "", "Dismissed"]) {
      await expect(
        resolveAutonomousSourcingRoleBrainSuggestion(
          port,
          command({
            resolution:
              resolution as ResolveAutonomousSourcingRoleBrainSuggestionCommand["resolution"],
          }),
        ),
      ).resolves.toEqual({
        lockVersion: null,
        outcome: "invalid_request",
        status: null,
        wasReplayed: false,
      });
    }
    expect(
      port.resolveAutonomousSourcingRoleBrainSuggestion,
    ).not.toHaveBeenCalled();
  });

  it("lets a failure of the port reach the caller", async () => {
    const port = webPort(async () => {
      throw new Error("database unavailable");
    });
    await expect(
      resolveAutonomousSourcingRoleBrainSuggestion(port, command()),
    ).rejects.toThrow("database unavailable");
  });
});

describe("raiseAutonomousSourcingRoleBrainSuggestions", () => {
  const workerOf = (
    rows: Awaited<
      ReturnType<
        AutonomousSourcingRoleBrainSuggestionsWorkerPort["raiseAutonomousSourcingRoleBrainSuggestions"]
      >
    >,
  ) => ({
    raiseAutonomousSourcingRoleBrainSuggestions: vi.fn(async () => rows),
  });

  it("asks for a batch of 25 Roles with the correlation id and sums what each Role did", async () => {
    const port = workerOf([
      {
        evidenceAddedCount: 0,
        outOfDateCount: 0,
        raisedCount: 2,
        roleId: id(1),
      },
      {
        evidenceAddedCount: 3,
        outOfDateCount: 1,
        raisedCount: 0,
        roleId: id(2),
      },
      {
        evidenceAddedCount: 0,
        outOfDateCount: 0,
        raisedCount: 0,
        roleId: id(3),
      },
    ]);
    await expect(
      raiseAutonomousSourcingRoleBrainSuggestions(port, { correlationId }),
    ).resolves.toEqual({
      evidenceAdded: 3,
      outOfDate: 1,
      raised: 2,
      rolesChecked: 3,
    });
    expect(autonomousSourcingRoleBrainSuggestionSweepBatch).toBe(25);
    expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions,
    ).toHaveBeenCalledWith({ batchSize: 25, correlationId });
  });

  it("reports counts only, never a Role or a suggestion", async () => {
    const port = workerOf([
      {
        evidenceAddedCount: 1,
        outOfDateCount: 1,
        raisedCount: 1,
        roleId: id(1),
      },
    ]);
    const result = await raiseAutonomousSourcingRoleBrainSuggestions(port, {
      correlationId,
    });
    expect(Object.keys(result).sort()).toEqual([
      "evidenceAdded",
      "outOfDate",
      "raised",
      "rolesChecked",
    ]);
    expect(JSON.stringify(result)).not.toContain(id(1));
  });

  it("answers zeros when no Role has anything new to read", async () => {
    await expect(
      raiseAutonomousSourcingRoleBrainSuggestions(workerOf([]), {
        batchSize: 5,
        correlationId,
      }),
    ).resolves.toEqual({
      evidenceAdded: 0,
      outOfDate: 0,
      raised: 0,
      rolesChecked: 0,
    });
  });

  it("passes a chosen batch size to the port", async () => {
    const port = workerOf([]);
    await raiseAutonomousSourcingRoleBrainSuggestions(port, {
      batchSize: 7,
      correlationId,
    });
    expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions,
    ).toHaveBeenCalledWith({ batchSize: 7, correlationId });
  });

  it("lets a failure of the door reach the caller, so the step is retried", async () => {
    const port = {
      raiseAutonomousSourcingRoleBrainSuggestions: vi.fn(async () => {
        throw new Error("database unavailable");
      }),
    };
    await expect(
      raiseAutonomousSourcingRoleBrainSuggestions(port, { correlationId }),
    ).rejects.toThrow("database unavailable");
  });
});
