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

import type { TalentPoolWorkerPort } from "@provena/application";
import {
  talentPoolRefreshPageSize,
  talentPoolRefreshRoundsPerRun,
} from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createRefreshTalentPool,
  talentPoolRefreshSchedule,
} from "./refresh-talent-pool";

type Doors = Pick<TalentPoolWorkerPort, "refreshTalentPoolEntries">;

/**
 * The database as the door sees it: a number of people and a persistent cursor. A page takes the next people
 * after the cursor; a page that finds none left completes the pass and returns the cursor to the start,
 * which is also how a page that is short reports the end. A door can be held busy by another run, refuse a
 * page size, or fail once.
 */
function database(
  people: number,
  options: {
    busy?: boolean;
    endless?: boolean;
    failOnCall?: number;
    invalid?: boolean;
  } = {},
) {
  let cursor = 0;
  let calls = 0;
  const handled: number[] = [];
  const refresh = vi.fn<Doors["refreshTalentPoolEntries"]>(async (command) => {
    calls += 1;
    if (options.failOnCall === calls) throw new Error("database unavailable");
    if (options.busy === true) return { outcome: "busy" };
    if (options.invalid === true) return { outcome: "invalid_request" };
    const end = options.endless === true ? cursor + command.limit : people;
    const upTo = Math.min(cursor + command.limit, end);
    const taken = Array.from({ length: upTo - cursor }, (_, i) => cursor + i);
    handled.push(...taken);
    const reachedEnd = taken.length < command.limit;
    cursor = reachedEnd ? 0 : upTo;
    return {
      awaitingRecordCount: reachedEnd ? 1 : 0,
      closedCount: 1,
      openedCount: taken.length,
      outcome: "refreshed",
      pageFull: !reachedEnd,
      passComplete: reachedEnd,
      readCount: taken.length,
      unchangedCount: 2,
      updatedCount: 3,
    };
  });
  return {
    doors: { refreshTalentPoolEntries: refresh } satisfies Doors,
    handled,
    refresh,
  };
}

function engine(doors: Doors) {
  return new InngestTestEngine({
    function: createRefreshTalentPool(
      new Inngest({ id: "refresh-talent-pool-test", isDev: true }),
      doors,
    ),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

beforeEach(() => {
  logged.length = 0;
});

describe("refresh talent pool", () => {
  it("declares one run at a time, five retries, no failure handler and a cron every fifteen minutes", () => {
    const fn = createRefreshTalentPool(
      new Inngest({ id: "refresh-talent-pool-test", isDev: true }),
      database(0).doors,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          name: string;
          onFailure?: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("refresh-talent-pool-v1");
    expect(options.name).toBe("Refresh the talent pool");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([{ cron: talentPoolRefreshSchedule }]);
    expect(talentPoolRefreshSchedule).toBe("CRON_TZ=UTC 13,28,43,58 * * * *");
    expect(talentPoolRefreshPageSize).toBe(500);
    expect(talentPoolRefreshRoundsPerRun).toBe(20);
  });

  it("takes pages until the pass completes and says so", async () => {
    const fake = database(1_200);
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: {
        awaitingRecord: 1,
        closed: 3,
        opened: 1_200,
        read: 1_200,
        unchanged: 6,
        updated: 9,
      },
      rounds: 3,
      stopReason: "pass_complete",
    });
    expect(fake.refresh).toHaveBeenCalledTimes(3);
    expect(
      fake.refresh.mock.calls.every(
        ([command]) => command.limit === talentPoolRefreshPageSize,
      ),
    ).toBe(true);
    expect(fake.handled).toHaveLength(1_200);
    expect(new Set(fake.handled).size).toBe(1_200);
  });

  it("ends a pass that is a whole page long with one more page that finds nobody", async () => {
    const fake = database(talentPoolRefreshPageSize);
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      rounds: 2,
      stopReason: "pass_complete",
    });
  });

  it("stops at the round limit and leaves the rest of the pass for the next run", async () => {
    const people = talentPoolRefreshPageSize * 25;
    const fake = database(people);
    const first = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(first.error).toBeUndefined();
    expect(first.result).toMatchObject({
      counts: {
        read: talentPoolRefreshPageSize * talentPoolRefreshRoundsPerRun,
      },
      rounds: talentPoolRefreshRoundsPerRun,
      stopReason: "round_limit",
    });
    const second = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(second.result).toMatchObject({
      counts: { read: talentPoolRefreshPageSize * 5 },
      rounds: 6,
      stopReason: "pass_complete",
    });
    expect(fake.handled).toHaveLength(people);
    expect(new Set(fake.handled).size).toBe(people);
  }, 120_000);

  it("never takes more than twenty pages however long the pass is", async () => {
    const fake = database(0, { endless: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({ stopReason: "round_limit" });
    expect(fake.refresh).toHaveBeenCalledTimes(talentPoolRefreshRoundsPerRun);
  }, 120_000);

  it("stops when another run holds the pass, as an answer and not a failure", async () => {
    const fake = database(10, { busy: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: {
        awaitingRecord: 0,
        closed: 0,
        opened: 0,
        read: 0,
        unchanged: 0,
        updated: 0,
      },
      rounds: 1,
      stopReason: "busy",
    });
    expect(fake.refresh).toHaveBeenCalledTimes(1);
  });

  it("stops on a refusal as an answer", async () => {
    const fake = database(10, { invalid: true });
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      rounds: 1,
      stopReason: "invalid_request",
    });
  });

  it("retries a page that throws and reaches the same result as a clean run", async () => {
    const clean = database(1_200);
    const expected = await engine(clean.doors).execute({ events: [cronEvent] });
    const failing = database(1_200, { failOnCall: 2 });
    const stopped = await engine(failing.doors).execute({
      events: [cronEvent],
    });
    expect(stopped.error).toBeDefined();
    const resumed = await engine(failing.doors).execute({
      events: [cronEvent],
    });
    expect(resumed.error).toBeUndefined();
    expect(new Set(failing.handled).size).toBe(1_200);
    expect(resumed.result).toMatchObject({ stopReason: "pass_complete" });
    expect(expected.result).toMatchObject({ stopReason: "pass_complete" });
  });

  it("answers and logs counts and reasons only", async () => {
    const fake = database(700);
    const result = await engine(fake.doors).execute({ events: [cronEvent] });
    assertNoPersonalData("talent pool refresh result", result.result);
    assertNoPersonalData("talent pool refresh logs", logged);
    expect(logged.length).toBeGreaterThan(0);
    for (const entry of logged) {
      expect(entry.message).toBe("talent_pool_refresh_step");
      expect(Object.keys(entry.fields).sort()).toEqual(
        [
          "awaiting_record_count",
          "closed_count",
          "opened_count",
          "outcome",
          "pass_complete",
          "read_count",
          "round",
          "unchanged_count",
          "updated_count",
        ].sort(),
      );
    }
  });
});
