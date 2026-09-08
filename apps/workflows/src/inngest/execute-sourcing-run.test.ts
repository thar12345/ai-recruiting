// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it } from "vitest";

import { testUuid } from "@provena/testkit";

import {
  createExecuteSourcingRun,
  unavailableSourcingExecutionFailure,
} from "./execute-sourcing-run";

const event = Object.freeze({
  data: Object.freeze({
    candidacyId: null,
    causationId: null,
    companyId: testUuid(1),
    correlationId: testUuid(2),
    outboxEventId: testUuid(3),
    recordId: testUuid(4),
    roleId: testUuid(5),
    schemaVersion: 1 as const,
  }),
  name: "provena/sourcing-run.execute.requested.v1" as const,
});

describe("unavailable sourcing Run executor", () => {
  it("consumes the registered IDs-only event without a provider or database port", async () => {
    const fn = createExecuteSourcingRun(
      new Inngest({ id: "sourcing-run-test", isDev: true }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "executor_unavailable",
      runId: event.data.recordId,
    });
    expect(result.ctx.step.run).toHaveBeenCalledTimes(1);
    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      retries: 5,
    });
    expect(fn.opts.triggers).toHaveLength(1);
  });

  it("keeps malformed failure payloads content-free", () => {
    const privateSentinel = "private-profile-value-must-not-persist";

    expect(
      unavailableSourcingExecutionFailure({ profile: privateSentinel }),
    ).toEqual({ outcome: "executor_unavailable", runId: null });
    expect(
      JSON.stringify(
        unavailableSourcingExecutionFailure({ profile: privateSentinel }),
      ),
    ).not.toContain(privateSentinel);
  });
});
