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

import type {
  BeginPersonProfileRefreshPortResult,
  ClaimPersonProfileRefreshesPortResult,
  PersonProfileRefreshWorkerPort,
  RecordPersonProfileRefreshCommand,
} from "@provena/application";
import { personProfileRefreshRequestedEventName } from "@provena/contracts";
import {
  assertNoPersonalData,
  FakePersonProfileRefresh,
} from "@provena/testkit";

import {
  createRefreshPersonProfile,
  personProfileRefreshSchedule,
} from "./refresh-person-profile";

type Doors = Pick<
  PersonProfileRefreshWorkerPort,
  | "beginPersonProfileRefresh"
  | "claimPersonProfileRefreshes"
  | "queueReadyPoolProfileRefreshes"
  | "readProfileCareerHistory"
  | "recordPersonProfileRefresh"
>;

const correlation = "00000000-0000-4000-8000-000000000f11";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-30T10:11:00.000Z");
const urlOf = (n: number) =>
  `https://www.linkedin.com/in/synthetic-refresh-${n}`;

const claim = (
  refreshes: readonly number[],
  interruptedCount = 0,
): ClaimPersonProfileRefreshesPortResult =>
  refreshes.length === 0
    ? { interruptedCount, outcome: "empty", refreshes: [] }
    : {
        interruptedCount,
        outcome: "claimed",
        refreshes: refreshes.map((n) => ({
          refreshId: id(n),
          requestedFor: "member" as const,
        })),
      };
const admitted = (n: number): BeginPersonProfileRefreshPortResult => ({
  linkedinUrl: urlOf(n),
  nextEligibleAt: null,
  outcome: "admitted",
  previousHistory: null,
  previousSnapshotId: id(900 + n),
  resultCode: null,
});
const refusedBegin = (
  outcome: BeginPersonProfileRefreshPortResult["outcome"],
  nextEligibleAt: Date | null = null,
): BeginPersonProfileRefreshPortResult => ({
  linkedinUrl: null,
  nextEligibleAt,
  outcome,
  previousHistory: null,
  previousSnapshotId: null,
  resultCode: null,
});

function doors(
  claims: readonly ClaimPersonProfileRefreshesPortResult[],
  queued = 2,
) {
  let index = 0;
  return {
    beginPersonProfileRefresh: vi
      .fn<Doors["beginPersonProfileRefresh"]>()
      .mockImplementation(async (command) =>
        admitted(Number(command.refreshId.slice(-12))),
      ),
    claimPersonProfileRefreshes: vi
      .fn<Doors["claimPersonProfileRefreshes"]>()
      .mockImplementation(async () => {
        const next = claims[index] ?? claim([]);
        index += 1;
        return next;
      }),
    queueReadyPoolProfileRefreshes: vi
      .fn<Doors["queueReadyPoolProfileRefreshes"]>()
      .mockResolvedValue({ outcome: "queued", queuedCount: queued }),
    readProfileCareerHistory: vi
      .fn<Doors["readProfileCareerHistory"]>()
      .mockResolvedValue({ history: null, outcome: "read" }),
    recordPersonProfileRefresh: vi
      .fn<Doors["recordPersonProfileRefresh"]>()
      .mockImplementation(
        async (command: RecordPersonProfileRefreshCommand) => ({
          outcome: "recorded",
          refreshOutcome: command.answer === "not_found" ? "not_found" : null,
          resultCode: null,
        }),
      ),
  } satisfies Doors;
}

function workflow(
  store: Doors,
  provider: FakePersonProfileRefresh,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createRefreshPersonProfile(
    new Inngest({ id: "refresh-person-profile-test", isDev: true }),
    store,
    provider,
    available,
    { correlationId: () => correlation, now: () => now },
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step that
  // completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((stepId) => ({ handler: () => undefined, id: stepId })),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };
const requestEvent = {
  data: {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: correlation,
    outboxEventId: id(700),
    recordId: id(701),
    roleId: null,
    schemaVersion: 1,
  },
  name: personProfileRefreshRequestedEventName,
};

beforeEach(() => {
  logged.length = 0;
});

describe("refresh stale and requested person profiles", () => {
  it("declares one run at a time, three crash retries, no failure handler, the request event and an hourly cron at minute 11 UTC", () => {
    const fn = createRefreshPersonProfile(
      new Inngest({ id: "refresh-person-profile-test", isDev: true }),
      doors([]),
      new FakePersonProfileRefresh(),
      true,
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
    expect(options.id).toBe("refresh-person-profile-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(
      options.triggers.map((trigger) => trigger.event ?? trigger.cron),
    ).toEqual([
      "provena/person-profile-refresh.requested.v1",
      "CRON_TZ=UTC 11 * * * *",
    ]);
    expect(personProfileRefreshSchedule).toBe("CRON_TZ=UTC 11 * * * *");
  });

  it("only ends abandoned work without the gate and the Crustdata key", async () => {
    const store = doors([claim([], 2)]);
    const provider = new FakePersonProfileRefresh();
    const result = await workflow(store, provider, false).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      counts: { admitted: 0, claimed: 0, interrupted: 2 },
      outcome: "configuration_unavailable",
      queued: 0,
      rounds: 0,
      stopReason: "configuration_unavailable",
    });
    expect(store.claimPersonProfileRefreshes).toHaveBeenCalledTimes(1);
    expect(store.claimPersonProfileRefreshes).toHaveBeenCalledWith({
      excludedRefreshIds: [],
      limit: 1,
    });
    for (const [name, door] of Object.entries(store)) {
      if (name !== "claimPersonProfileRefreshes") {
        expect(door).not.toHaveBeenCalled();
      }
    }
    expect(provider.calls).toEqual([]);
    expect(Object.keys(result.state)).toHaveLength(1);
  });

  it("queues the Ready pool, works every batch and ends when nothing is left, with counts only", async () => {
    const store = doors([claim([1, 2], 1), claim([3]), claim([])], 4);
    const provider = new FakePersonProfileRefresh();
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: {
        admitted: 3,
        ambiguous: 0,
        changed: 0,
        claimed: 3,
        ended: 0,
        failed: 0,
        interrupted: 1,
        moveNotStored: 0,
        moved: 0,
        notFound: 3,
        released: 0,
        unchanged: 0,
      },
      outcome: "done",
      queued: 4,
      rounds: 3,
      stopReason: "nothing_left",
    });
    expect(store.queueReadyPoolProfileRefreshes).toHaveBeenCalledWith({
      correlationId: correlation,
      limit: 25,
    });
    expect(provider.calls).toEqual([urlOf(1), urlOf(2), urlOf(3)]);
    // Each round leaves out the requests the run has finished with.
    expect(store.claimPersonProfileRefreshes.mock.calls).toEqual([
      [{ excludedRefreshIds: [], limit: 5 }],
      [{ excludedRefreshIds: [id(1), id(2)], limit: 5 }],
      [{ excludedRefreshIds: [id(1), id(2), id(3)], limit: 5 }],
    ]);
    assertNoPersonalData("refresh result", result.result);
    assertNoPersonalData("refresh logs", logged);
    expect(logged.map((entry) => entry.message)).toEqual([
      "person_profile_refresh_queue",
      "person_profile_refresh_step",
      "person_profile_refresh_step",
      "person_profile_refresh_step",
    ]);
    expect(Object.keys(logged[1]!.fields).sort()).toEqual([
      "admitted",
      "ambiguous",
      "changed",
      "claimed",
      "ended",
      "failed",
      "interrupted",
      "move_not_stored",
      "moved",
      "not_found",
      "outcome",
      "released",
      "round",
      "stop_reason",
      "unchanged",
    ]);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "outcome",
      "queued",
    ]);
    expect(JSON.stringify(result.state)).not.toContain("synthetic-refresh");
  });

  it("runs the same body for the request event as for the cron", async () => {
    const store = doors([claim([1]), claim([])]);
    const provider = new FakePersonProfileRefresh();
    const result = await workflow(store, provider).execute({
      events: [requestEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "done", rounds: 2 });
    expect(store.queueReadyPoolProfileRefreshes).toHaveBeenCalledTimes(1);
    expect(provider.calls).toEqual([urlOf(1)]);
  });

  it("stops at the cap in the middle of a batch, and the next run resumes with the requests left", async () => {
    const first = doors([claim([1, 2, 3])]);
    first.beginPersonProfileRefresh.mockImplementation(async (command) =>
      command.refreshId === id(2)
        ? refusedBegin("cap_reached")
        : admitted(Number(command.refreshId.slice(-12))),
    );
    const provider = new FakePersonProfileRefresh();
    const stopped = await workflow(first, provider).execute({
      events: [cronEvent],
    });
    expect(stopped.result).toMatchObject({
      counts: { admitted: 1, claimed: 2 },
      outcome: "stopped",
      rounds: 1,
      stopReason: "cap_reached",
    });
    expect(provider.calls).toEqual([urlOf(1)]);
    expect(first.claimPersonProfileRefreshes).toHaveBeenCalledTimes(1);

    // The next hour the database still names the two requests that were not sent.
    const second = doors([claim([2, 3]), claim([])]);
    const resumed = await workflow(
      second,
      new FakePersonProfileRefresh(),
    ).execute({
      events: [cronEvent],
    });
    expect(resumed.result).toMatchObject({
      counts: { admitted: 2 },
      outcome: "done",
    });
  });

  it("ends the run at the daily share", async () => {
    const store = doors([claim([1])]);
    store.beginPersonProfileRefresh.mockResolvedValue(
      refusedBegin("daily_limit_reached"),
    );
    const result = await workflow(
      store,
      new FakePersonProfileRefresh(),
    ).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      stopReason: "daily_limit_reached",
    });
  });

  it("sleeps until the pacing allows another call, then goes on", async () => {
    const store = doors([claim([1]), claim([1]), claim([])]);
    store.beginPersonProfileRefresh
      .mockResolvedValueOnce(
        refusedBegin("waiting", new Date("2026-11-30T10:11:04.000Z")),
      )
      .mockResolvedValue(admitted(1));
    const provider = new FakePersonProfileRefresh();
    const result = await workflow(store, provider, true, [
      "wait-for-crustdata-pacing-0",
    ]).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(provider.calls).toEqual([urlOf(1)]);
    expect(result.result).toMatchObject({ outcome: "done", rounds: 3 });
    expect(store.claimPersonProfileRefreshes.mock.calls[1]).toEqual([
      { excludedRefreshIds: [], limit: 5 },
    ]);
  });

  it("settles a provider error as failed and goes on", async () => {
    const store = doors([claim([1, 2]), claim([])]);
    const provider = new FakePersonProfileRefresh({
      refresh: {
        [urlOf(1)]: {
          creditsUsedMilli: 1000,
          errorCode: "provider_response_malformed",
          outcome: "failed",
        },
      },
    });
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      counts: { claimed: 2, failed: 1, notFound: 1 },
      outcome: "done",
    });
    expect(store.recordPersonProfileRefresh.mock.calls[0]![0]).toEqual({
      answer: "failed",
      creditsUsedMilli: 1000,
      errorCode: "provider_response_malformed",
      refreshId: id(1),
    });
  });

  it("releases a refused request and ends the run on an account-level refusal", async () => {
    const store = doors([claim([1, 2])]);
    store.recordPersonProfileRefresh.mockResolvedValue({
      outcome: "released",
      refreshOutcome: null,
      resultCode: null,
    });
    const provider = new FakePersonProfileRefresh({
      refresh: {
        [urlOf(1)]: {
          errorCode: "provider_credits_exhausted",
          outcome: "refused",
          retryAfterMs: null,
        },
      },
    });
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      counts: { claimed: 1, released: 1 },
      outcome: "stopped",
      stopReason: "provider_credits_exhausted",
    });
    expect(provider.calls).toEqual([urlOf(1)]);
  });

  it("surfaces a failing door so the run retries, and a retry does not send a request that was begun", async () => {
    const store = doors([claim([1])]);
    store.recordPersonProfileRefresh.mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    const provider = new FakePersonProfileRefresh();
    const failed = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(failed.error).toBeDefined();
    expect(JSON.stringify(failed.error)).toContain("database unavailable");
    expect(provider.calls).toEqual([urlOf(1)]);

    // The call was fenced in the database before it was made: the request is dispatching, so the claim no
    // longer names it, and a begin that did see it would answer not eligible.
    const retry = doors([claim([1]), claim([])]);
    retry.beginPersonProfileRefresh.mockResolvedValueOnce(
      refusedBegin("not_eligible"),
    );
    const retried = await workflow(retry, provider).execute({
      events: [cronEvent],
    });
    expect(retried.error).toBeUndefined();
    expect(provider.calls).toEqual([urlOf(1)]);
    expect(retried.result).toMatchObject({
      counts: { admitted: 0, claimed: 1 },
      outcome: "done",
    });
  });

  it("surfaces a queue door that refuses so the run retries", async () => {
    const store = doors([claim([1])]);
    store.queueReadyPoolProfileRefreshes.mockResolvedValue({
      outcome: "invalid_request",
      queuedCount: null,
    });
    const provider = new FakePersonProfileRefresh();
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeDefined();
    expect(store.claimPersonProfileRefreshes).not.toHaveBeenCalled();
    expect(provider.calls).toEqual([]);
  });

  it("ends a run that never stops at twenty rounds, with round_limit", async () => {
    const store = doors(
      Array.from({ length: 25 }, (_unused, n) => claim([n + 1])),
    );
    const result = await workflow(
      store,
      new FakePersonProfileRefresh(),
    ).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 20,
      stopReason: "round_limit",
    });
    expect(store.claimPersonProfileRefreshes).toHaveBeenCalledTimes(20);
  });
});
