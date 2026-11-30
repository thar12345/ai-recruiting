import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  outcomeEventSourceKinds,
  outcomeProjectionScanLimitMaximum,
  outcomeRestampKinds,
  outcomeRestampScanLimitMaximum,
} from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createOutcomeEventsRepository,
  type OutcomeEventsQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi.fn<OutcomeEventsQueryExecutor>().mockResolvedValue(rows);
  return { execute, ...createOutcomeEventsRepository(execute, error) };
}
type Executor = ReturnType<typeof repository>["execute"];

function text(execute: Executor): string {
  return execute.mock.calls[0]![0].join("?");
}
function sent(execute: Executor): readonly unknown[] {
  return execute.mock.calls[0]!.slice(1);
}

const projectRow = (overrides: Record<string, unknown> = {}) => [
  {
    droppedCodeCount: 1,
    lapDone: false,
    outcome: "projected",
    projectedCount: 7,
    scannedCount: 10,
    supersededCount: 2,
    ...overrides,
  },
];
const refusal = (outcome: string) => [
  {
    droppedCodeCount: null,
    lapDone: null,
    outcome,
    projectedCount: null,
    scannedCount: null,
    supersededCount: null,
  },
];
const restampRow = (overrides: Record<string, unknown> = {}) => [
  {
    lapDone: false,
    outcome: "restamped",
    restampedCount: 3,
    scannedCount: 10,
    skippedCount: 1,
    ...overrides,
  },
];
const restampRefusal = (outcome: string) => [
  {
    lapDone: null,
    outcome,
    restampedCount: null,
    scannedCount: null,
    skippedCount: null,
  },
];

describe("outcome events repository", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  it("calls the project door with the source and the window and reads its counts", async () => {
    const { execute, projectOutcomeEvents } = repository(projectRow());
    await expect(
      projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "reply_label_event",
      }),
    ).resolves.toEqual({
      droppedCodeCount: 1,
      lapDone: false,
      outcome: "projected",
      projectedCount: 7,
      scannedCount: 10,
      supersededCount: 2,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(text(execute)).toContain("from private.project_outcome_events(");
    expect(text(execute)).toContain("::pg_catalog.text");
    expect(text(execute)).toContain("::pg_catalog.int4");
    expect(sent(execute)).toEqual(["reply_label_event", 10]);
  });

  it("calls the restamp door with the kind and the window and reads its counts", async () => {
    const { execute, restampOutcomeEvents } = repository(restampRow());
    await expect(
      restampOutcomeEvents({ kind: "training_use_restamp", scanLimit: 10 }),
    ).resolves.toEqual({
      lapDone: false,
      outcome: "restamped",
      restampedCount: 3,
      scannedCount: 10,
      skippedCount: 1,
    });
    expect(text(execute)).toContain("from private.restamp_outcome_events(");
    expect(sent(execute)).toEqual(["training_use_restamp", 10]);
  });

  it("reads the end of a table exactly when the window was short", async () => {
    await expect(
      repository(
        projectRow({ lapDone: true, scannedCount: 4, projectedCount: 4 }),
      ).projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "chat_run_result",
      }),
    ).resolves.toMatchObject({ lapDone: true, scannedCount: 4 });
    await expect(
      repository(
        restampRow({ lapDone: true, scannedCount: 4 }),
      ).restampOutcomeEvents({
        kind: "employer_restamp",
        scanLimit: 10,
      }),
    ).resolves.toMatchObject({ lapDone: true, scannedCount: 4 });
    await expect(
      repository(projectRow({ lapDone: true })).projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "chat_run_result",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository(
        projectRow({ lapDone: false, scannedCount: 4 }),
      ).projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "chat_run_result",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository(
        restampRow({ lapDone: false, scannedCount: 4 }),
      ).restampOutcomeEvents({
        kind: "employer_restamp",
        scanLimit: 10,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("reads busy and invalid_request and refuses a count they cannot carry", async () => {
    for (const outcome of ["busy", "invalid_request"] as const) {
      await expect(
        repository(refusal(outcome)).projectOutcomeEvents({
          scanLimit: 10,
          sourceKind: "candidate_state_event",
        }),
      ).resolves.toEqual({ outcome });
      await expect(
        repository(restampRefusal(outcome)).restampOutcomeEvents({
          kind: "employer_restamp",
          scanLimit: 10,
        }),
      ).resolves.toEqual({ outcome });
    }
    await expect(
      repository(
        refusal("busy").map((row) => ({ ...row, scannedCount: 0 })),
      ).projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "candidate_state_event",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository(
        restampRefusal("busy").map((row) => ({ ...row, lapDone: false })),
      ).restampOutcomeEvents({ kind: "employer_restamp", scanLimit: 10 }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a result that does not fit what the request could have produced", async () => {
    const project = (rows: unknown) =>
      repository(rows).projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "submission_decision",
      });
    const restamp = (rows: unknown) =>
      repository(rows).restampOutcomeEvents({
        kind: "training_use_restamp",
        scanLimit: 10,
      });
    for (const rows of [
      [],
      [...projectRow(), ...projectRow()],
      projectRow({ outcome: "done" }),
      projectRow({ scannedCount: 11 }),
      projectRow({ projectedCount: 11 }),
      projectRow({ supersededCount: 15 }),
      projectRow({ droppedCodeCount: 1401 }),
      projectRow({ scannedCount: -1 }),
      projectRow({ scannedCount: 1.5 }),
      projectRow({ scannedCount: "10" }),
      projectRow({ lapDone: "false" }),
      [{ ...projectRow()[0], extra: 1 }],
      [{ outcome: "projected" }],
    ]) {
      await expect(project(rows)).rejects.toThrow("database unavailable");
    }
    for (const rows of [
      [],
      [...restampRow(), ...restampRow()],
      restampRow({ outcome: "projected" }),
      restampRow({ scannedCount: 11 }),
      restampRow({ restampedCount: 11 }),
      restampRow({ skippedCount: 8 }),
      restampRow({ restampedCount: -1 }),
      restampRow({ lapDone: null }),
      [{ ...restampRow()[0], extra: 1 }],
    ]) {
      await expect(restamp(rows)).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a command the door would refuse, without a call", async () => {
    const { execute, projectOutcomeEvents, restampOutcomeEvents } =
      repository(projectRow());
    const badProject = [
      { scanLimit: 10, sourceKind: "employer_restamp" },
      { scanLimit: 10, sourceKind: "nope" },
      { scanLimit: 0, sourceKind: "reply_label_event" },
      {
        scanLimit: outcomeProjectionScanLimitMaximum + 1,
        sourceKind: "reply_label_event",
      },
      { scanLimit: 1.5, sourceKind: "reply_label_event" },
    ] as const;
    for (const command of badProject) {
      await expect(projectOutcomeEvents(command as never)).rejects.toThrow(
        "database unavailable",
      );
    }
    const badRestamp = [
      { kind: "reply_label_event", scanLimit: 10 },
      { kind: "employer_restamp", scanLimit: 0 },
      {
        kind: "employer_restamp",
        scanLimit: outcomeRestampScanLimitMaximum + 1,
      },
    ] as const;
    for (const command of badRestamp) {
      await expect(restampOutcomeEvents(command as never)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts every source, every restamp and the largest window", async () => {
    for (const sourceKind of outcomeEventSourceKinds) {
      await expect(
        repository(
          projectRow({
            droppedCodeCount: 0,
            lapDone: false,
            projectedCount: 0,
            scannedCount: outcomeProjectionScanLimitMaximum,
            supersededCount: 0,
          }),
        ).projectOutcomeEvents({
          scanLimit: outcomeProjectionScanLimitMaximum,
          sourceKind,
        }),
      ).resolves.toMatchObject({ outcome: "projected" });
    }
    for (const kind of outcomeRestampKinds) {
      await expect(
        repository(
          restampRow({
            restampedCount: 0,
            scannedCount: outcomeRestampScanLimitMaximum,
            skippedCount: 0,
          }),
        ).restampOutcomeEvents({
          kind,
          scanLimit: outcomeRestampScanLimitMaximum,
        }),
      ).resolves.toMatchObject({ outcome: "restamped" });
    }
  });

  it("maps a failing executor to the runtime error", async () => {
    const execute = vi
      .fn<OutcomeEventsQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const repo = createOutcomeEventsRepository(execute, error);
    await expect(
      repo.projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "reply_label_event",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repo.restampOutcomeEvents({ kind: "employer_restamp", scanLimit: 10 }),
    ).rejects.toThrow("database unavailable");
  });

  it("serves the doors to the worker runtime only", async () => {
    prisma.query
      .mockResolvedValueOnce(projectRow())
      .mockResolvedValueOnce(restampRow());
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "reply_label_event",
      }),
    ).resolves.toMatchObject({ outcome: "projected" });
    await expect(
      worker.restampOutcomeEvents({ kind: "employer_restamp", scanLimit: 10 }),
    ).resolves.toMatchObject({ outcome: "restamped" });
    await worker.close();
    await expect(
      worker.projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "reply_label_event",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    const asWorker = web as unknown as typeof worker;
    await expect(
      asWorker.projectOutcomeEvents({
        scanLimit: 10,
        sourceKind: "reply_label_event",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWorker.restampOutcomeEvents({
        kind: "employer_restamp",
        scanLimit: 10,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(2);
  });
});
