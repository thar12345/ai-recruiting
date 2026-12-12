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

import type { OutcomeProjectionWorkerPort } from "@provena/application";
import {
  outcomeEventSourceKinds,
  outcomeProjectionRoundsPerKind,
  outcomeProjectionScanLimit,
  outcomeRestampKinds,
  outcomeRestampRoundsPerKind,
  outcomeRestampScanLimit,
  type OutcomeEventSourceKind,
  type OutcomeRestampKind,
} from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createProjectOutcomeEvents,
  outcomeProjectionSchedule,
} from "./project-outcome-events";

type Doors = Pick<
  OutcomeProjectionWorkerPort,
  "projectOutcomeEvents" | "restampOutcomeEvents"
>;
type Kind = OutcomeEventSourceKind | OutcomeRestampKind;

/**
 * The database as the doors see it: each table is a row count and a persistent cursor, a window is the next
 * rows after the cursor, the rows a walk has projected are remembered, and a window that is short returns the
 * cursor to the start. A row can become eligible late, and a walk can be held busy or refused.
 */
function database(
  sizes: Partial<Record<Kind, number>> = {},
  options: {
    busy?: readonly Kind[];
    endless?: boolean;
    failOn?: { kind: Kind; call: number };
    invalid?: readonly Kind[];
  } = {},
) {
  const cursors = new Map<Kind, number>();
  const eligible = new Map<Kind, Set<number>>();
  const done = new Map<Kind, number[]>();
  const calls = new Map<Kind, number>();
  const size = (kind: Kind) => sizes[kind] ?? 0;
  const rows = (kind: Kind) => {
    let set = eligible.get(kind);
    if (set === undefined) {
      set = new Set(Array.from({ length: size(kind) }, (_, index) => index));
      eligible.set(kind, set);
    }
    return set;
  };
  const window = (kind: Kind, limit: number) => {
    const call = (calls.get(kind) ?? 0) + 1;
    calls.set(kind, call);
    if (options.failOn?.kind === kind && options.failOn.call === call) {
      throw new Error("database unavailable");
    }
    const after = cursors.get(kind) ?? 0;
    const end = options.endless === true ? after + limit : size(kind);
    const upTo = Math.min(after + limit, end);
    const scanned = upTo - after;
    const taken = [...rows(kind)].filter(
      (row) =>
        row >= after && row < upTo && !(done.get(kind) ?? []).includes(row),
    );
    done.set(kind, [...(done.get(kind) ?? []), ...taken]);
    const lapDone = scanned < limit;
    cursors.set(kind, lapDone ? 0 : upTo);
    return { lapDone, scanned, taken };
  };
  const project = vi.fn<Doors["projectOutcomeEvents"]>(async (command) => {
    if (options.invalid?.includes(command.sourceKind)) {
      return { outcome: "invalid_request" };
    }
    if (options.busy?.includes(command.sourceKind)) return { outcome: "busy" };
    const result = window(command.sourceKind, command.scanLimit);
    return {
      droppedCodeCount: 0,
      lapDone: result.lapDone,
      outcome: "projected",
      projectedCount: result.taken.length,
      scannedCount: result.scanned,
      supersededCount: 0,
    };
  });
  const restamp = vi.fn<Doors["restampOutcomeEvents"]>(async (command) => {
    if (options.busy?.includes(command.kind)) return { outcome: "busy" };
    const result = window(command.kind, command.scanLimit);
    return {
      lapDone: result.lapDone,
      outcome: "restamped",
      restampedCount: result.taken.length,
      scannedCount: result.scanned,
      skippedCount: 0,
    };
  });
  return {
    become: (kind: Kind, row: number) => rows(kind).add(row),
    doors: {
      projectOutcomeEvents: project,
      restampOutcomeEvents: restamp,
    } satisfies Doors,
    done,
    project,
    restamp,
  };
}

function engine(doors: Doors) {
  return new InngestTestEngine({
    function: createProjectOutcomeEvents(
      new Inngest({ id: "project-outcome-events-test", isDev: true }),
      doors,
    ),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

beforeEach(() => {
  logged.length = 0;
});

describe("project outcome events", () => {
  it("declares one run at a time, five retries, no failure handler and a cron every five minutes", () => {
    const fn = createProjectOutcomeEvents(
      new Inngest({ id: "project-outcome-events-test", isDev: true }),
      database().doors,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          onFailure?: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("project-outcome-events-v1");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([{ cron: outcomeProjectionSchedule }]);
    expect(outcomeProjectionSchedule).toBe(
      "CRON_TZ=UTC 4,9,14,19,24,29,34,39,44,49,54,59 * * * *",
    );
  });

  it("walks each source and each restamp once when every table is small, and says it is caught up", async () => {
    const fake = database({ chat_run_result: 5, employer_restamp: 3 });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ stopReason: "caught_up" });
    const walks = (
      result.result as {
        walks: Record<Kind, { changed: number; rounds: number; stop: string }>;
      }
    ).walks;
    expect(Object.keys(walks)).toEqual([
      ...outcomeEventSourceKinds,
      ...outcomeRestampKinds,
    ]);
    for (const walk of Object.values(walks)) {
      expect(walk).toMatchObject({ rounds: 1, stop: "lap_done" });
    }
    expect(walks.chat_run_result.changed).toBe(5);
    expect(walks.employer_restamp.changed).toBe(3);
    expect(fake.project).toHaveBeenCalledTimes(outcomeEventSourceKinds.length);
    expect(fake.restamp).toHaveBeenCalledTimes(outcomeRestampKinds.length);
  });

  it("backfills a table of twenty-five windows over two runs and projects each row once", async () => {
    const rows = outcomeProjectionScanLimit * 25;
    const fake = database({ candidate_state_event: rows });
    const first = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(first.error).toBeUndefined();
    expect(first.result).toMatchObject({
      stopReason: "round_limit",
      walks: {
        candidate_state_event: {
          changed: outcomeProjectionScanLimit * outcomeProjectionRoundsPerKind,
          rounds: outcomeProjectionRoundsPerKind,
          stop: "round_limit",
        },
      },
    });
    const second = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({
      stopReason: "caught_up",
      walks: {
        candidate_state_event: {
          changed: outcomeProjectionScanLimit * 5,
          rounds: 6,
          stop: "lap_done",
        },
      },
    });
    const projected = fake.done.get("candidate_state_event")!;
    expect(projected).toHaveLength(rows);
    expect(new Set(projected).size).toBe(rows);
    expect(
      fake.project.mock.calls.every(
        ([command]) => command.scanLimit === outcomeProjectionScanLimit,
      ),
    ).toBe(true);
  });

  it("is safe to stop and resume: a window that fails leaves the cursor, and the next run reaches the same state as a clean one", async () => {
    const rows = outcomeProjectionScanLimit * 3 + 7;
    const clean = database({ reply_label_event: rows });
    await engine(clean.doors).execute({ events: [cronEvent] });

    const failing = database(
      { reply_label_event: rows },
      { failOn: { call: 3, kind: "reply_label_event" } },
    );
    const stopped = await engine(failing.doors).execute({
      events: [cronEvent],
    });
    expect(stopped.error).toBeDefined();
    expect(failing.done.get("reply_label_event")).toHaveLength(
      outcomeProjectionScanLimit * 2,
    );
    const resumed = await engine(failing.doors).execute({
      events: [cronEvent],
    });
    expect(resumed.error).toBeUndefined();
    expect(failing.done.get("reply_label_event")).toEqual(
      clean.done.get("reply_label_event"),
    );
    expect(new Set(failing.done.get("reply_label_event")).size).toBe(rows);
  });

  it("stops only the walk another run holds, and goes on with the rest", async () => {
    const fake = database(
      { chat_review_action: 4, submission_decision: 6 },
      { busy: ["chat_review_action"] },
    );
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      walks: {
        chat_review_action: { changed: 0, rounds: 1, stop: "busy" },
        submission_decision: { changed: 6, stop: "lap_done" },
      },
    });
    expect(
      fake.project.mock.calls.filter(
        ([command]) => command.sourceKind === "chat_review_action",
      ),
    ).toHaveLength(1);
    expect(fake.project).toHaveBeenCalledTimes(outcomeEventSourceKinds.length);
  });

  it("answers a refusal as a stop of that walk, not as a failure", async () => {
    const fake = database({}, { invalid: ["autonomous_judgement"] });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      walks: { autonomous_judgement: { rounds: 1, stop: "invalid_request" } },
    });
  });

  it("picks up a row that became eligible after its window was passed on the next lap", async () => {
    const fake = database({ triage_close_feedback: 10 });
    await engine(fake.doors).execute({ events: [cronEvent] });
    expect(fake.done.get("triage_close_feedback")).toHaveLength(10);
    fake.become("triage_close_feedback", 3);
    const second = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(second.result).toMatchObject({
      walks: { triage_close_feedback: { changed: 0, stop: "lap_done" } },
    });
    expect(fake.done.get("triage_close_feedback")).toHaveLength(10);
  });

  it("ends every walk that keeps finding full windows at its round limit", async () => {
    const fake = database({}, { endless: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ stopReason: "round_limit" });
    for (const kind of outcomeEventSourceKinds) {
      expect(
        fake.project.mock.calls.filter(
          ([command]) => command.sourceKind === kind,
        ),
      ).toHaveLength(outcomeProjectionRoundsPerKind);
    }
    for (const kind of outcomeRestampKinds) {
      expect(
        fake.restamp.mock.calls.filter(([command]) => command.kind === kind),
      ).toHaveLength(outcomeRestampRoundsPerKind);
    }
    expect(fake.restamp.mock.calls[0]![0].scanLimit).toBe(
      outcomeRestampScanLimit,
    );
  }, 120_000);

  it("answers and logs counts and codes only", async () => {
    const fake = database({
      autonomous_review_decision: 12,
      training_use_restamp: 4,
    });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    assertNoPersonalData("projection result", result.result);
    assertNoPersonalData("projection logs", logged);
    assertNoPersonalData(
      "projection step outputs",
      Object.values(result.state),
    );
    expect(
      logged.every((entry) => entry.message === "outcome_projection_step"),
    ).toBe(true);
    const projected = logged.find(
      (entry) => entry.fields.outcome === "projected",
    );
    expect(Object.keys(projected!.fields).sort()).toEqual([
      "dropped_code_count",
      "kind",
      "lap_done",
      "outcome",
      "projected_count",
      "round",
      "scanned_count",
      "superseded_count",
    ]);
    const stamped = logged.find(
      (entry) => entry.fields.outcome === "restamped",
    );
    expect(Object.keys(stamped!.fields).sort()).toEqual([
      "kind",
      "lap_done",
      "outcome",
      "restamped_count",
      "round",
      "scanned_count",
      "skipped_count",
    ]);
  });
});
