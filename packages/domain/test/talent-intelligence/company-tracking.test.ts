import { describe, expect, it } from "vitest";

import {
  isMarketTrackingRequestFinal,
  marketCompanyConflictResolveOutcomes,
  marketCompanyPeerTrackingOutcomes,
  marketCompanyTrackingRequestOutcomes,
  marketCompanyUntrackOutcomes,
  marketTrackingFailResultCodes,
  marketTrackingMaximumRounds,
  marketTrackingRequestEntryReasons,
  marketTrackingRequestResultCodes,
  marketTrackingRequestStatuses,
  marketTrackingRequestStatusResultCodes,
} from "../../src/index.js";

describe("the tracking request vocabulary", () => {
  it("names who asked and where a request stands", () => {
    expect([...marketTrackingRequestEntryReasons]).toEqual(["member", "peer"]);
    expect([...marketTrackingRequestStatuses]).toEqual([
      "pending",
      "dispatching",
      "tracked",
      "not_confirmed",
      "conflict",
      "failed",
      "not_sent",
    ]);
  });

  it("gives every status its result codes, and no code to two statuses", () => {
    expect(Object.keys(marketTrackingRequestStatusResultCodes).sort()).toEqual(
      [...marketTrackingRequestStatuses].sort(),
    );
    const seen = new Set<string>();
    for (const status of marketTrackingRequestStatuses) {
      for (const code of marketTrackingRequestStatusResultCodes[status]) {
        expect(seen.has(code), `${code} is held by one status`).toBe(false);
        seen.add(code);
      }
    }
    expect([...seen].sort()).toEqual(
      [...marketTrackingRequestResultCodes].sort(),
    );
  });

  it("gives a pending or dispatching request no code, and every other status one", () => {
    expect(marketTrackingRequestStatusResultCodes.pending).toEqual([]);
    expect(marketTrackingRequestStatusResultCodes.dispatching).toEqual([]);
    for (const status of marketTrackingRequestStatuses) {
      if (isMarketTrackingRequestFinal(status)) {
        expect(
          marketTrackingRequestStatusResultCodes[status].length,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("puts a request that was never sent under not_sent, retries exhausted included", () => {
    expect(marketTrackingRequestStatusResultCodes.not_sent).toContain(
      "retries_exhausted",
    );
    expect(marketTrackingRequestStatusResultCodes.not_sent).toContain(
      "cap_reached",
    );
    expect(marketTrackingRequestStatusResultCodes.failed).toEqual([
      "provider_failed",
      "lookup_interrupted",
    ]);
  });

  it("reads pending and dispatching as the only open statuses", () => {
    expect(
      marketTrackingRequestStatuses.filter(
        (status) => !isMarketTrackingRequestFinal(status),
      ),
    ).toEqual(["pending", "dispatching"]);
  });

  it("lets the fail door end a job only with a code that sent nothing", () => {
    for (const code of marketTrackingFailResultCodes) {
      expect(marketTrackingRequestStatusResultCodes.not_sent).toContain(code);
    }
  });

  it("names what each door answers", () => {
    expect([...marketCompanyTrackingRequestOutcomes]).toEqual([
      "queued",
      "tracked",
      "already_tracked",
      "idempotency_conflict",
      "invalid_request",
      "actor_forbidden",
    ]);
    expect([...marketCompanyPeerTrackingOutcomes]).toEqual([
      "queued",
      "tracked",
      "conflict",
      "limit_reached",
      "idempotency_conflict",
      "invalid_request",
    ]);
    expect([...marketCompanyUntrackOutcomes]).toContain("untracked");
    expect([...marketCompanyConflictResolveOutcomes]).toContain("stale");
  });

  it("tries a lookup at most three rounds", () => {
    expect(marketTrackingMaximumRounds).toBe(3);
  });
});
