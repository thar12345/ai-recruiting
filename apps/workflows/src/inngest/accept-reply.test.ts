// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  AcceptReplyHandoffCommand,
  AcceptReplyHandoffOutcome,
  OperatorAlert,
  ReplyHandoffAcknowledgementOutcome,
} from "@provena/application";

import { createAcceptReply, raiseTriageIntakeFailure } from "./accept-reply";

const ids = {
  correlation: "00000000-0000-4000-8000-000000000701",
  message: "00000000-0000-4000-8000-000000000702",
  outbox: "00000000-0000-4000-8000-000000000703",
} as const;

const now = new Date("2026-09-17T10:00:00.000Z");

/**
 * The acceptance rules `accept_reply_handoff` enforces, reduced to one reply:
 * accepted once, and an acknowledgement answers only the handoff's current
 * published generation. What the reply records is kept so a test can read it.
 */
class FakeReplyIntake {
  readonly alerts: OperatorAlert[] = [];
  readonly commands: AcceptReplyHandoffCommand[] = [];
  acceptedAt: Date | null = null;
  acknowledged = false;
  currentGeneration = 1;
  failWith: Error | null = null;
  recordedAcknowledgement: ReplyHandoffAcknowledgementOutcome | null = null;

  readonly acceptReplyHandoff = vi.fn(
    async (
      command: AcceptReplyHandoffCommand,
    ): Promise<AcceptReplyHandoffOutcome> => {
      this.commands.push(command);
      if (this.failWith !== null) throw this.failWith;
      const outcome =
        this.acceptedAt === null ? "accepted" : "already_accepted";
      this.acceptedAt ??= command.now;
      let acknowledgement: ReplyHandoffAcknowledgementOutcome;
      if (command.dispatchGeneration !== this.currentGeneration) {
        acknowledgement = "stale_generation";
      } else if (this.acknowledged) {
        acknowledgement = "already_accepted";
      } else {
        this.acknowledged = true;
        acknowledgement = "accepted";
      }
      this.recordedAcknowledgement = acknowledgement;
      return {
        acknowledgement,
        classificationState: command.classifierEnabled
          ? "requested"
          : "not_enabled",
        dispatchGeneration: command.dispatchGeneration,
        outcome,
      };
    },
  );

  readonly raise = vi.fn(async (alert: OperatorAlert) => {
    this.alerts.push(alert);
  });
}

function event(dispatchGeneration = 1) {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: null,
      correlationId: ids.correlation,
      dispatchGeneration,
      outboxEventId: ids.outbox,
      recordId: ids.message,
      roleId: null,
      schemaVersion: 1,
    },
    name: "provena/reply.classify.requested.v1",
  };
}

function engine(store: FakeReplyIntake, classifierEnabled = false) {
  const fn = createAcceptReply(
    new Inngest({ id: "accept-reply-test", isDev: true }),
    store,
    classifierEnabled,
    () => now,
  );
  return new InngestTestEngine({ function: fn });
}

describe("accept-reply-v1", () => {
  it("declares global and per-reply concurrency, five retries and the reply handoff trigger", () => {
    const fn = createAcceptReply(
      new Inngest({ id: "accept-reply-test", isDev: true }),
      new FakeReplyIntake(),
      false,
    );

    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 10 }, { key: "event.data.recordId", limit: 1 }],
      id: "accept-reply-v1",
      retries: 5,
      triggers: [{ event: "provena/reply.classify.requested.v1" }],
    });
  });

  it("accepts the reply against the envelope's exact generation", async () => {
    const store = new FakeReplyIntake();

    const result = await engine(store).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toStrictEqual({
      acknowledgement: "accepted",
      classificationState: "not_enabled",
      dispatchGeneration: 1,
      outcome: "accepted",
    });
    expect(store.commands).toStrictEqual([
      {
        classifierEnabled: false,
        correlationId: ids.correlation,
        dispatchGeneration: 1,
        messageId: ids.message,
        now,
      },
    ]);
  });

  it("converges when the same generation is delivered again", async () => {
    const store = new FakeReplyIntake();

    await engine(store).execute({ events: [event()] });
    const again = await engine(store).execute({ events: [event()] });

    expect(again.error).toBeUndefined();
    expect(again.result).toMatchObject({
      acknowledgement: "already_accepted",
      outcome: "already_accepted",
    });
    expect(store.acceptedAt).toStrictEqual(now);
  });

  it("records stale_generation for an older generation and returns without a retry", async () => {
    const store = new FakeReplyIntake();
    store.currentGeneration = 2;

    await engine(store).execute({ events: [event(2)] });
    const older = await engine(store).execute({ events: [event(1)] });

    expect(older.error).toBeUndefined();
    expect(older.result).toStrictEqual({
      acknowledgement: "stale_generation",
      classificationState: "not_enabled",
      dispatchGeneration: 1,
      outcome: "already_accepted",
    });
    expect(store.recordedAcknowledgement).toBe("stale_generation");
    expect(store.acknowledged).toBe(true);
    expect(store.acceptReplyHandoff).toHaveBeenCalledTimes(2);
  });

  it.each([
    [false, "not_enabled"],
    [true, "requested"],
  ] as const)(
    "passes classifier gate %s to intake without changing acceptance",
    async (classifierEnabled, classificationState) => {
      const store = new FakeReplyIntake();

      const result = await engine(store, classifierEnabled).execute({
        events: [event()],
      });

      expect(result.result).toMatchObject({
        classificationState,
        outcome: "accepted",
      });
      expect(store.commands[0]?.classifierEnabled).toBe(classifierEnabled);
    },
  );

  it("throws on a database failure so the delivery is retried", async () => {
    const store = new FakeReplyIntake();
    store.failWith = new Error("Triage intake database unavailable.");

    const result = await engine(store).execute({ events: [event()] });

    // The step's error reaches Inngest unchanged, which is what schedules the
    // next attempt; only the SDK's failure handler raises the task.
    expect(result.error).toMatchObject({
      message: "Triage intake database unavailable.",
    });
    expect(result.result).toBeUndefined();
    expect(store.acceptReplyHandoff).toHaveBeenCalledOnce();
    expect(store.raise).not.toHaveBeenCalled();
  });

  it("returns identifiers and outcomes only", async () => {
    const store = new FakeReplyIntake();

    const result = await engine(store).execute({ events: [event()] });

    expect(Object.keys(result.result as object).sort()).toStrictEqual([
      "acknowledgement",
      "classificationState",
      "dispatchGeneration",
      "outcome",
    ]);
  });
});

describe("raiseTriageIntakeFailure", () => {
  it("raises one manual Triage task keyed by the reply", async () => {
    const store = new FakeReplyIntake();

    await expect(
      raiseTriageIntakeFailure(store, event(3).data),
    ).resolves.toStrictEqual({ outcome: "raised" });
    expect(store.alerts).toStrictEqual([
      {
        dedupeKey: `triage_intake_failed:${ids.message}`,
        reasonCode: "triage_intake_failed",
        subjectId: ids.outbox,
        subjectType: "outbox_event",
        type: "manual_triage",
      },
    ]);
  });

  it("raises nothing when the original envelope no longer parses", async () => {
    const store = new FakeReplyIntake();

    await expect(
      raiseTriageIntakeFailure(store, { recordId: "not-a-uuid" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(store.raise).not.toHaveBeenCalled();
  });
});
