// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  pollLinkedInInboxOnce,
  reduceLinkedInInboundObservations,
  type HeyReachInboxPort,
  type LinkedInInboundReducerStore,
  type LinkedInInboxStore,
} from "@provena/application";
import { createPollLinkedInInbox } from "./poll-linkedin-inbox";

vi.mock("@provena/application", () => ({
  pollLinkedInInboxOnce: vi.fn(),
  reduceLinkedInInboundObservations: vi.fn(),
}));
const now = () => new Date("2026-11-22T12:00:00Z");
const timer = { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } };
const persisted = {
  outcome: "persisted" as const,
  observationsCreated: 2,
  messagesCreated: 1,
};
const reduced = {
  reduced: 2,
  attributed: 0,
  quarantined: 2,
  preBoundaryHistory: 0,
  outboundEcho: 0,
  controlInventoryIncomplete: 1,
  intentsCreated: 3,
  invalidRequests: 0,
};
const idleReduction = {
  outcome: "reduced",
  reduced: 0,
  attributed: 0,
  quarantined: 0,
  preBoundaryHistory: 0,
  outboundEcho: 0,
  controlInventoryIncomplete: 0,
  intentsCreated: 0,
  invalidRequests: 0,
};
function ports() {
  const store: LinkedInInboxStore & LinkedInInboundReducerStore = {
    reduceLinkedInInboundObservation: vi.fn(),
    claimLinkedInInboxPoll: vi.fn(),
    settleLinkedInInboxDiscovery: vi.fn(),
    settleLinkedInInboxThread: vi.fn(),
    failLinkedInInboxPoll: vi.fn(),
    redactLinkedInInboxObservations: vi.fn().mockResolvedValue(3),
  };
  const provider: HeyReachInboxPort = {
    discover: vi.fn(),
    readThread: vi.fn(),
  };
  return { store, provider, workspaceId: "123" };
}
function inngest() {
  return new Inngest({ id: "linkedin-inbox-test", isDev: true });
}
beforeEach(() => {
  vi.mocked(pollLinkedInInboxOnce).mockReset().mockResolvedValue({
    outcome: "idle",
    observationsCreated: 0,
    messagesCreated: 0,
  });
  vi.mocked(reduceLinkedInInboundObservations).mockReset().mockResolvedValue({
    reduced: 0,
    attributed: 0,
    quarantined: 0,
    preBoundaryHistory: 0,
    outboundEcho: 0,
    controlInventoryIncomplete: 0,
    intentsCreated: 0,
    invalidRequests: 0,
  });
});

describe("scoped LinkedIn inbox worker", () => {
  it("pins bounded cron execution and zero automatic retries", () => {
    expect(
      createPollLinkedInInbox(inngest(), ports(), { now }).opts,
    ).toMatchObject({
      id: "poll-linkedin-inbox-v1",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [{ cron: "* * * * *" }],
    });
  });
  it("redacts retained observations even with provider polling disabled", async () => {
    const dependencies = { ...ports(), provider: null };
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "disabled",
      polls: 0,
      redacted: 3,
    });
    expect(
      dependencies.store.redactLinkedInInboxObservations,
    ).toHaveBeenCalledExactlyOnceWith({ limit: 100 });
    expect(pollLinkedInInboxOnce).not.toHaveBeenCalled();
  });
  it("caps each run at ten independently admitted reads and emits aggregate counts only", async () => {
    vi.mocked(pollLinkedInInboxOnce).mockResolvedValue(persisted);
    const dependencies = ports();
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(pollLinkedInInboxOnce).toHaveBeenCalledTimes(10);
    expect(result.result).toEqual({
      outcome: "processed",
      polls: 10,
      held: 0,
      unavailable: 0,
      stale: 0,
      observationsCreated: 20,
      messagesCreated: 10,
      redacted: 3,
      reduction: { before: idleReduction, after: idleReduction },
    });
    expect(pollLinkedInInboxOnce).toHaveBeenCalledWith(
      { store: dependencies.store, provider: dependencies.provider },
      { workspaceId: "123", correlationId: expect.any(String) },
      { now, deadline: new Date("2026-11-22T12:03:00Z") },
    );
    expect(Object.keys(result.result ?? {})).not.toContain("profileUrl");
  });
  it("stops on an idle claim without consuming the rest of the run", async () => {
    vi.mocked(pollLinkedInInboxOnce).mockResolvedValueOnce(persisted);
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(result.result).toMatchObject({ polls: 1 });
    expect(pollLinkedInInboxOnce).toHaveBeenCalledTimes(2);
  });
  it("honors the shared elapsed run deadline", async () => {
    let clock = now().getTime();
    vi.mocked(pollLinkedInInboxOnce).mockImplementation(async () => {
      clock += 100_000;
      return persisted;
    });
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), ports(), {
        now: () => new Date(clock),
      }),
    }).execute({ events: [timer] });
    expect(result.result).toMatchObject({ polls: 2 });
    expect(pollLinkedInInboxOnce).toHaveBeenCalledTimes(2);
  });
  it("includes redaction time in the same run budget", async () => {
    let clock = now().getTime();
    const dependencies = ports();
    vi.mocked(
      dependencies.store.redactLinkedInInboxObservations,
    ).mockImplementation(async () => {
      clock += 100_000;
      return 1;
    });
    vi.mocked(pollLinkedInInboxOnce).mockImplementation(async () => {
      clock += 100_000;
      return persisted;
    });
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), dependencies, {
        now: () => new Date(clock),
      }),
    }).execute({ events: [timer] });
    expect(result.result).toMatchObject({ polls: 1, redacted: 1 });
    expect(pollLinkedInInboxOnce).toHaveBeenCalledOnce();
  });
  it("replaces private thrown errors with one opaque failure", async () => {
    vi.mocked(pollLinkedInInboxOnce).mockRejectedValue(
      new Error("private transport payload"),
    );
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(result.error).toMatchObject({
      message: "linkedin_inbox_poll_failed",
    });
    expect(JSON.stringify(result.error)).not.toContain(
      "private transport payload",
    );
  });
  it("reduces pending observations before and after polling, even with the provider gate off", async () => {
    vi.mocked(reduceLinkedInInboundObservations).mockResolvedValue(reduced);
    const dependencies = { ...ports(), provider: null };
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(reduceLinkedInInboundObservations).toHaveBeenCalledTimes(2);
    expect(reduceLinkedInInboundObservations).toHaveBeenCalledWith(
      dependencies.store,
      { correlationId: expect.any(String), limit: 25 },
      { now, deadline: new Date("2026-11-22T12:00:30Z") },
    );
    expect(result.result).toMatchObject({
      outcome: "disabled",
      redacted: 3,
      reduction: {
        before: { outcome: "reduced", ...reduced },
        after: { outcome: "reduced", ...reduced },
      },
    });
    const serialized = JSON.stringify(result.result);
    for (const forbidden of [
      "profileUrl",
      "body",
      "personId",
      "enrollmentId",
      "observationId",
      "messageId",
      "conversationId",
    ])
      expect(serialized).not.toContain(forbidden);
  });
  it("still polls, redacts and reduces again when the first reduction fails, then fails opaquely", async () => {
    vi.mocked(reduceLinkedInInboundObservations)
      .mockRejectedValueOnce(new Error("private reducer payload"))
      .mockResolvedValueOnce(reduced);
    vi.mocked(pollLinkedInInboxOnce).mockResolvedValueOnce(persisted);
    const dependencies = ports();
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(
      dependencies.store.redactLinkedInInboxObservations,
    ).toHaveBeenCalledOnce();
    expect(pollLinkedInInboxOnce).toHaveBeenCalledTimes(2);
    expect(reduceLinkedInInboundObservations).toHaveBeenCalledTimes(2);
    expect(result.error).toMatchObject({
      message: "linkedin_inbound_reduction_failed",
    });
    expect(JSON.stringify(result.error)).not.toContain(
      "private reducer payload",
    );
  });
  it("fails the run opaquely after a refused reducer door", async () => {
    vi.mocked(reduceLinkedInInboundObservations).mockResolvedValue({
      ...reduced,
      invalidRequests: 1,
    });
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(pollLinkedInInboxOnce).toHaveBeenCalled();
    expect(result.error).toMatchObject({
      message: "linkedin_inbound_reduction_failed",
    });
  });
  it("still reduces after a failed poll step", async () => {
    vi.mocked(pollLinkedInInboxOnce).mockRejectedValue(new Error("private"));
    const result = await new InngestTestEngine({
      function: createPollLinkedInInbox(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(reduceLinkedInInboundObservations).toHaveBeenCalledTimes(2);
    expect(result.error).toMatchObject({
      message: "linkedin_inbox_poll_failed",
    });
  });
});
