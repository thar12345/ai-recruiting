import { describe, expect, it } from "vitest";

import {
  contextAskOutcomes,
  contextOpenAsksMaximum,
  contextRequestAnswerableAfterFulfilledDays,
  contextRequestAnswerableUntil,
  contextRequestCancelReasons,
  contextRequestExpiresAt,
  contextRequestKinds,
  contextRequestLifetimeDays,
  contextRequestOpenStatuses,
  contextRequestQueuedBy,
  contextRequestResultsMaximum,
  contextRequestStatuses,
  isContextRequestAnswerable,
  isContextRequestStatus,
  normalizeContextAskResults,
} from "../src/index.js";

const queuedAt = new Date("2026-11-01T00:00:00.000Z");
const day = 86_400_000;

describe("context request vocabulary", () => {
  it("names the kinds, statuses, outcomes and limits", () => {
    expect(contextRequestKinds).toEqual([
      "company_initial",
      "role_initial",
      "refresh",
      "follow_up",
    ]);
    expect(contextRequestStatuses).toEqual([
      "queued",
      "in_progress",
      "fulfilled",
      "expired",
      "cancelled",
    ]);
    expect(contextRequestOpenStatuses).toEqual(["queued", "in_progress"]);
    expect(contextAskOutcomes).toEqual([
      "found",
      "nothing_found",
      "source_unavailable",
      "declined",
    ]);
    expect(contextRequestQueuedBy).toEqual([
      "client_connect",
      "member",
      "sweep",
      "brain_build",
    ]);
    expect(contextRequestCancelReasons).toEqual([
      "role_archived",
      "company_archived",
    ]);
    expect(contextRequestLifetimeDays).toBe(14);
    expect(contextRequestAnswerableAfterFulfilledDays).toBe(7);
    expect(contextRequestResultsMaximum).toBe(50);
    expect(contextOpenAsksMaximum).toBe(200);
    expect(isContextRequestStatus("queued")).toBe(true);
    expect(isContextRequestStatus("done")).toBe(false);
  });
});

describe("context request answerability", () => {
  const expiresAt = contextRequestExpiresAt(queuedAt);

  it("expires 14 days after it was queued", () => {
    expect(expiresAt.getTime() - queuedAt.getTime()).toBe(14 * day);
  });

  it("answers an open request until its expiry, exclusive", () => {
    for (const status of ["queued", "in_progress"] as const) {
      const request = { status, expiresAt, fulfilledAt: null };
      expect(contextRequestAnswerableUntil(request)).toEqual(expiresAt);
      expect(
        isContextRequestAnswerable(request, new Date(expiresAt.getTime() - 1)),
      ).toBe(true);
      expect(isContextRequestAnswerable(request, expiresAt)).toBe(false);
    }
  });

  it("answers a fulfilled request for 7 days after fulfilment, exclusive", () => {
    const fulfilledAt = new Date("2026-11-05T10:00:00.000Z");
    const request = { status: "fulfilled" as const, expiresAt, fulfilledAt };
    const until = new Date(fulfilledAt.getTime() + 7 * day);
    expect(contextRequestAnswerableUntil(request)).toEqual(until);
    expect(
      isContextRequestAnswerable(request, new Date(until.getTime() - 1)),
    ).toBe(true);
    expect(isContextRequestAnswerable(request, until)).toBe(false);
  });

  it("does not use the original expiry for a fulfilled request", () => {
    const fulfilledAt = new Date(expiresAt.getTime() - day);
    const request = { status: "fulfilled" as const, expiresAt, fulfilledAt };
    expect(
      isContextRequestAnswerable(
        request,
        new Date(expiresAt.getTime() + 2 * day),
      ),
    ).toBe(true);
  });

  it("never answers a terminal request", () => {
    for (const status of ["expired", "cancelled"] as const) {
      const request = { status, expiresAt, fulfilledAt: null };
      expect(contextRequestAnswerableUntil(request)).toBeNull();
      expect(isContextRequestAnswerable(request, queuedAt)).toBe(false);
    }
  });

  it("fails closed on a fulfilled request with no fulfilment time", () => {
    const request = {
      status: "fulfilled" as const,
      expiresAt,
      fulfilledAt: null,
    };
    expect(contextRequestAnswerableUntil(request)).toBeNull();
    expect(isContextRequestAnswerable(request, queuedAt)).toBe(false);
  });
});

describe("normalizeContextAskResults", () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";

  it("accepts one to fifty results", () => {
    expect(
      normalizeContextAskResults([{ askId: first, outcome: "found" }]),
    ).toEqual({ ok: true, value: [{ askId: first, outcome: "found" }] });
    const fifty = Array.from({ length: 50 }, (_, index) => ({
      askId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      outcome: "declined",
    }));
    expect(normalizeContextAskResults(fifty).ok).toBe(true);
  });

  it("refuses an empty report, 51 results and a non-array", () => {
    expect(normalizeContextAskResults([]).ok).toBe(false);
    const fiftyOne = Array.from({ length: 51 }, (_, index) => ({
      askId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      outcome: "found",
    }));
    expect(normalizeContextAskResults(fiftyOne).ok).toBe(false);
    expect(normalizeContextAskResults(null).ok).toBe(false);
    expect(normalizeContextAskResults({}).ok).toBe(false);
    expect(normalizeContextAskResults("found").ok).toBe(false);
  });

  it("refuses a bad entry shape", () => {
    const refused: unknown[] = [
      [null],
      ["found"],
      [[first, "found"]],
      [{ askId: first }],
      [{ outcome: "found" }],
      [{ askId: first, outcome: "found", itemCount: 3 }],
      [{ askId: "not-a-uuid", outcome: "found" }],
      [{ askId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", outcome: "found" }],
      [{ askId: 7, outcome: "found" }],
      [{ askId: first, outcome: "maybe" }],
      [{ askId: first, outcome: 1 }],
    ];
    for (const raw of refused) {
      expect(normalizeContextAskResults(raw).ok).toBe(false);
    }
  });

  it("refuses a duplicate ask id even with different outcomes", () => {
    expect(
      normalizeContextAskResults([
        { askId: first, outcome: "found" },
        { askId: first, outcome: "declined" },
      ]).ok,
    ).toBe(false);
    expect(
      normalizeContextAskResults([
        { askId: first, outcome: "found" },
        { askId: second, outcome: "nothing_found" },
      ]).ok,
    ).toBe(true);
  });
});
