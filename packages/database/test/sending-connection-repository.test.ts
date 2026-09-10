import { describe, expect, it, vi } from "vitest";

import type { OutreachActor } from "@provena/application";

import {
  createSendingConnectionRepository,
  type SendingConnectionQueryExecutor,
} from "../src/sending-connection-repository.js";

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const safeDatabaseError = "The runtime database is unavailable.";
const checkedAt = new Date("2026-09-04T11:45:00.000Z");

const actor: OutreachActor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const summaryRow = Object.freeze({
  globalUnmatchedReplyCount: 4,
  lastErrorCode: null,
  lastHealthCheckAt: checkedAt,
  mailboxesFailed: 0,
  mailboxesNotStarted: 1,
  mailboxesPaused: 0,
  mailboxesReady: 2,
  mailboxesWarming: 3,
  status: "connected",
  webhookState: "lagging",
});

function executorReturning(
  ...results: readonly unknown[]
): SendingConnectionQueryExecutor {
  let call = 0;
  return vi.fn().mockImplementation(async () => {
    const result = results[Math.min(call, results.length - 1)];
    call += 1;
    return result;
  });
}

function repository(execute: SendingConnectionQueryExecutor) {
  return createSendingConnectionRepository(
    execute,
    () => new Error(safeDatabaseError),
  );
}

describe("sending connection repository", () => {
  it("reads the stored status, check time, code, and counts", async () => {
    const execute = executorReturning([summaryRow]);

    await expect(
      repository(execute).loadSendingConnectionSummary(actor, "instantly"),
    ).resolves.toStrictEqual({
      globalUnmatchedReplyCount: 4,
      lastErrorCode: null,
      lastHealthCheckAt: checkedAt,
      mailboxes: {
        failed: 0,
        notStarted: 1,
        paused: 0,
        ready: 2,
        warming: 3,
      },
      provider: "instantly",
      status: "connected",
      webhookState: "lagging",
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(
      (execute as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.join("?"),
    ).toContain("from private.load_sending_connection_summary(");
  });

  it("reads a degraded connection with its code and check time", async () => {
    const summary = await repository(
      executorReturning([
        {
          ...summaryRow,
          lastErrorCode: "rate_limited",
          status: "degraded",
        },
      ]),
    ).loadSendingConnectionSummary(actor, "instantly");

    expect(summary?.status).toBe("degraded");
    expect(summary?.lastErrorCode).toBe("rate_limited");
    expect(summary?.lastHealthCheckAt).toStrictEqual(checkedAt);
  });

  it("reads an unprobed connection as pending and unchecked", async () => {
    const summary = await repository(
      executorReturning([
        {
          ...summaryRow,
          lastErrorCode: null,
          lastHealthCheckAt: null,
          mailboxesNotStarted: 0,
          mailboxesReady: 0,
          mailboxesWarming: 0,
          status: "pending",
        },
      ]),
    ).loadSendingConnectionSummary(actor, "instantly");

    expect(summary?.status).toBe("pending");
    expect(summary?.lastHealthCheckAt).toBeNull();
  });

  it("reports a revoked connection as disconnected rather than connected", async () => {
    const summary = await repository(
      executorReturning([{ ...summaryRow, status: "revoked" }]),
    ).loadSendingConnectionSummary(actor, "instantly");

    expect(summary?.status).toBe("disconnected");
  });

  it("reads no row as nothing to say", async () => {
    await expect(
      repository(executorReturning([])).loadSendingConnectionSummary(
        actor,
        "instantly",
      ),
    ).resolves.toBeNull();
  });

  it("refuses a status the connection enum cannot hold", async () => {
    await expect(
      repository(
        executorReturning([{ ...summaryRow, status: "healthy" }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses an error code no probe could have written", async () => {
    await expect(
      repository(
        executorReturning([{ ...summaryRow, lastErrorCode: "Rate Limited!" }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a count that is not a whole number of mailboxes", async () => {
    await expect(
      repository(
        executorReturning([{ ...summaryRow, mailboxesWarming: -1 }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      repository(
        executorReturning([{ ...summaryRow, mailboxesReady: 1.5 }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses webhook state or unmatched counts outside the closed contract", async () => {
    await expect(
      repository(
        executorReturning([{ ...summaryRow, webhookState: "active" }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      repository(
        executorReturning([{ ...summaryRow, globalUnmatchedReplyCount: -1 }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a row carrying a column it cannot describe", async () => {
    await expect(
      repository(
        executorReturning([{ ...summaryRow, mailboxesRetired: 4 }]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses more than one summary for one provider", async () => {
    await expect(
      repository(
        executorReturning([summaryRow, summaryRow]),
      ).loadSendingConnectionSummary(actor, "instantly"),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses an actor identifier that is not a UUID without querying", async () => {
    const execute = executorReturning([summaryRow]);

    await expect(
      repository(execute).loadSendingConnectionSummary(
        { actorAuthUserId: authUserId, actorMemberId: "not-a-uuid" },
        "instantly",
      ),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});
