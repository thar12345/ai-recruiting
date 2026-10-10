// Source: apps/workflows/src/inngest/classify-reply.test.ts (trimmed, names
// generalised to Example*). A reference, not built code. Each case maps to a
// rule in references/runtime-policy.md; delete cases that do not apply and
// keep the ones that pin a failure path. In a real test file the
// `@vitest-environment node` pragma below must be on line 1.
//
// Contents: fixtures (ids, database, event, workflow), then cases for the
// declared options, no-PII output, terminal return, retryable throw, busy
// lease, throwing port, and the dead-letter and lease-polling helpers.

// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ExampleJobStorePort } from "@provena/application";
import { FakeExampleModel } from "@provena/testkit";

import {
  createExample,
  deadLetterExample,
  settleExampleFailure,
} from "./example";

const ids = {
  claim: "00000000-0000-4000-8000-000000000703",
  company: "00000000-0000-4000-8000-000000000704",
  correlation: "00000000-0000-4000-8000-000000000705",
  job: "00000000-0000-4000-8000-000000000706",
  outbox: "00000000-0000-4000-8000-000000000708",
} as const;

// Synthetic words the claim hands the model. They must never appear in
// anything the engine returns.
const sensitiveWords = "Synthetic reply: Tuesday at ten works for a call.";

function database(): ExampleJobStorePort {
  return {
    claimExample: vi.fn().mockResolvedValue({
      claim: { claimToken: ids.claim, input: { words: sensitiveWords } },
      outcome: "claimed",
    }),
    completeExample: vi.fn().mockResolvedValue({ outcome: "completed" }),
    deadLetterExample: vi.fn().mockResolvedValue({ outcome: "dead_lettered" }),
    failExample: vi.fn().mockResolvedValue({ outcome: "failed" }),
  };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: null,
      schemaVersion: 1,
    },
    name: "provena/example.run.requested.v1",
  };
}

function workflow(db: ExampleJobStorePort, model: FakeExampleModel) {
  const fn = createExample(
    new Inngest({ id: "example-test", isDev: true }),
    db,
    model,
  );
  return new InngestTestEngine({ function: fn });
}

let db: ExampleJobStorePort;

beforeEach(() => {
  db = database();
});

describe("example workflow", () => {
  it("declares the id, retries, concurrency and trigger", () => {
    const fn = createExample(
      new Inngest({ id: "example-test", isDev: true }),
      db,
      new FakeExampleModel("success"),
    );
    // The SDK keeps the declared options on `opts`; there is no public getter.
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("example-v1");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.companyId", limit: 2 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/example.run.requested.v1",
    ]);
  });

  it("completes and persists no sensitive text", async () => {
    const engine = workflow(db, new FakeExampleModel("success"));

    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ jobId: ids.job, outcome: "completed" });
    // Step output is persisted by Inngest, so the serialised result is the
    // surface to check.
    expect(JSON.stringify(result.result)).not.toContain("Tuesday");
  });

  it("returns a terminal refusal without spending a retry", async () => {
    const engine = workflow(db, new FakeExampleModel("refusal"));

    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "failed" });
    expect(db.failExample).toHaveBeenCalledWith(
      expect.objectContaining({ retryable: false }),
    );
  });

  it("throws for the next attempt on a retryable failure", async () => {
    const engine = workflow(db, new FakeExampleModel("timeout"));

    const result = await engine.execute({ events: [event()] });

    expect(result.error).toMatchObject({ message: "example_retryable" });
    expect(db.failExample).toHaveBeenCalledWith(
      expect.objectContaining({ retryable: true }),
    );
  });

  it("retries a busy claim after the lease without reaching the model", async () => {
    vi.mocked(db.claimExample).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-09-11T09:02:00.000Z",
    });
    const model = new FakeExampleModel("success");

    const result = await workflow(db, model).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "example_claim_busy",
      name: "RetryAfterError",
    });
    expect(model.requests).toHaveLength(0);
  });

  it("lets a throwing port fail the attempt and dead-letters nothing", async () => {
    vi.mocked(db.claimExample).mockRejectedValue(new Error("database down"));

    const result = await workflow(db, new FakeExampleModel("success")).execute({
      events: [event()],
    });

    expect(result.error).toMatchObject({ message: "database down" });
    expect(db.deadLetterExample).not.toHaveBeenCalled();
  });

  it("dead-letters the job when the retry budget is spent", async () => {
    await expect(deadLetterExample(db, event().data)).resolves.toStrictEqual({
      outcome: "dead_lettered",
    });
    expect(db.deadLetterExample).toHaveBeenCalledWith(ids.job);
  });

  it("dead-letters nothing when the original envelope no longer parses", async () => {
    await expect(
      deadLetterExample(db, { recordId: "not-a-uuid" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(db.deadLetterExample).not.toHaveBeenCalled();
  });

  it("polls past each live lease before dead-lettering", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-09-11T09:02:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleExampleFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(sleepUntil.mock.calls).toEqual([
      [new Date("2026-09-11T09:02:01.000Z"), 0],
    ]);
  });
});
