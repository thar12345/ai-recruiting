import type { ProviderCallContext } from "@provena/application";
import {
  callProviderWithDeadline,
  classifyProviderHttpStatus,
  interactiveProviderTimeoutMs,
  ProviderCallError,
} from "@provena/integrations/outreach/execution";
import { describe, expect, it } from "vitest";

import { syntheticPersonalData, testUuid } from "../src/index.js";

const start = new Date("2026-08-31T12:00:00.000Z");

function context(
  deadlineMs = interactiveProviderTimeoutMs,
): ProviderCallContext {
  return Object.freeze({
    correlationId: testUuid(61),
    deadline: new Date(start.getTime() + deadlineMs),
    idempotencyKey: "v1|send_sequence_step|" + testUuid(62),
    providerConnectionId: testUuid(63),
    reconciliationTag: "pvna1.send-sequence-step.deadbeef",
  });
}

describe("classifyProviderHttpStatus", () => {
  it("maps the statuses the retry table names", () => {
    expect(classifyProviderHttpStatus(429, 30)).toEqual({
      kind: "rate_limited",
      retryAfterMs: 30_000,
      retryable: true,
      status: 429,
    });
    expect(classifyProviderHttpStatus(503)).toMatchObject({
      kind: "transient",
      retryable: true,
    });
    expect(classifyProviderHttpStatus(408)).toMatchObject({
      kind: "transient",
      retryable: true,
    });
    expect(classifyProviderHttpStatus(422)).toMatchObject({
      kind: "invalid_request",
      retryable: false,
    });
  });

  it("does not retry an authorization failure from the status alone", () => {
    for (const status of [401, 403]) {
      expect(classifyProviderHttpStatus(status)).toMatchObject({
        kind: "unauthorized",
        retryable: false,
      });
    }
  });

  it("holds a conflict for reconciliation rather than retrying it", () => {
    expect(classifyProviderHttpStatus(409)).toMatchObject({
      kind: "conflict",
      retryable: false,
    });
  });
});

describe("callProviderWithDeadline", () => {
  it("passes an abort signal to the call and returns its outcome", async () => {
    let received: AbortSignal | null = null;

    const outcome = await callProviderWithDeadline(
      context(),
      async (signal) => {
        received = signal;
        return "external-1";
      },
      (externalId) => ({ externalId, outcome: "accepted" }),
      { now: () => start.getTime() },
    );

    expect(outcome).toEqual({ externalId: "external-1", outcome: "accepted" });
    expect(received).not.toBeNull();
  });

  it("treats an expired deadline as ambiguous rather than failed", async () => {
    let called = false;

    const outcome = await callProviderWithDeadline(
      context(),
      async () => {
        called = true;
        return "external-1";
      },
      (externalId) => ({ externalId, outcome: "accepted" }),
      { now: () => start.getTime() + interactiveProviderTimeoutMs },
    );

    expect(called).toBe(false);
    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_deadline_expired_before_call",
    });
  });

  it("aborts a call that overruns and reports it ambiguous", async () => {
    const outcome = await callProviderWithDeadline(
      context(5),
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
      (externalId) => ({ externalId, outcome: "accepted" }),
      { now: () => start.getTime() },
    );

    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_call_deadline_exceeded",
    });
  });

  it("converts a classified provider error into a rejection", async () => {
    const outcome = await callProviderWithDeadline(
      context(),
      async () => {
        throw new ProviderCallError(
          "provider_rate_limited",
          classifyProviderHttpStatus(429, 5),
        );
      },
      (externalId: string) => ({ externalId, outcome: "accepted" }),
      { now: () => start.getTime() },
    );

    expect(outcome).toEqual({
      errorCode: "provider_rate_limited",
      kind: "rate_limited",
      outcome: "rejected",
      retryable: true,
    });
  });

  it("treats an unclassified throw as ambiguous, never as a clean failure", async () => {
    const outcome = await callProviderWithDeadline(
      context(),
      async () => {
        throw new Error("socket hang up");
      },
      (externalId: string) => ({ externalId, outcome: "accepted" }),
      { now: () => start.getTime() },
    );

    expect(outcome).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_call_failed_unclassified",
    });
  });

  it("keeps a thrown provider error free of request and response material", () => {
    const error = new ProviderCallError(
      "provider_invalid_request",
      classifyProviderHttpStatus(422),
    );
    const serialized = `${error.name} ${error.message} ${String(error.stack)}`;

    for (const value of Object.values(syntheticPersonalData)) {
      expect(serialized).not.toContain(value);
    }
    expect(Object.keys(error)).not.toContain("body");
  });
});
