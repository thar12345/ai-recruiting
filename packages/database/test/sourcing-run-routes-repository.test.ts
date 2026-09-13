import { describe, expect, it, vi } from "vitest";

import {
  createSourcingRunRoutesRepository,
  type SourcingRunRoutesQueryExecutor,
} from "../src/sourcing-run-routes-repository.js";

const command = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  roleId: "00000000-0000-4000-8000-000000000003",
  sourcingRunId: "00000000-0000-4000-8000-000000000004",
});

const route = Object.freeze({
  ordinal: 0,
  childId: null,
  intent: null,
  kind: "filtered",
  sort: "profile_updated",
  query: null,
  share: 100,
  requestedLimit: 300,
  probeTotalCount: null,
  probeObservedAt: null,
  searchState: "not_started",
  attemptCount: 0,
  replacementAuthorized: false,
  providerTotalCount: null,
  returnedCount: null,
  ingestionState: null,
  ingestedCount: 0,
  quarantinedCount: 0,
  duplicateAcrossRoutesCount: 0,
  retrievalFitCounts: null,
  cohortPlan: null,
  cohort: null,
  allocation: null,
});

describe("createSourcingRunRoutesRepository", () => {
  it("calls the protected read with the exact actor, Role and Run", async () => {
    const execute = vi.fn<SourcingRunRoutesQueryExecutor>().mockResolvedValue([
      {
        result: {
          schemaVersion: 1,
          outcome: "available",
          sourcingRunId: command.sourcingRunId,
          routes: [route],
        },
      },
    ]);
    const repository = createSourcingRunRoutesRepository(execute);

    await expect(repository.loadSourcingRunRoutes(command)).resolves.toEqual({
      schemaVersion: 1,
      outcome: "available",
      sourcingRunId: command.sourcingRunId,
      routes: [route],
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain("private.load_sourcing_run_routes(");
    expect(values).toEqual([
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.sourcingRunId,
    ]);
  });

  it("returns closed forbidden and not-found outcomes", async () => {
    const execute = vi
      .fn<SourcingRunRoutesQueryExecutor>()
      .mockResolvedValue([
        { result: { schemaVersion: 1, outcome: "forbidden" } },
      ]);
    await expect(
      createSourcingRunRoutesRepository(execute).loadSourcingRunRoutes(command),
    ).resolves.toEqual({ schemaVersion: 1, outcome: "forbidden" });
  });

  it("raises its controlled error for malformed or failed reads", async () => {
    const controlled = new Error("controlled");
    const malformed = vi
      .fn<SourcingRunRoutesQueryExecutor>()
      .mockResolvedValue([
        { result: { schemaVersion: 1, outcome: "available", routes: [] } },
      ]);
    await expect(
      createSourcingRunRoutesRepository(
        malformed,
        () => controlled,
      ).loadSourcingRunRoutes(command),
    ).rejects.toBe(controlled);
    const failed = vi
      .fn<SourcingRunRoutesQueryExecutor>()
      .mockRejectedValue(new Error("PRIVATE_DRIVER_DETAIL"));
    await expect(
      createSourcingRunRoutesRepository(
        failed,
        () => controlled,
      ).loadSourcingRunRoutes(command),
    ).rejects.toBe(controlled);
  });
});
