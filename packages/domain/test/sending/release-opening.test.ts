import { describe, expect, it } from "vitest";
import {
  planSendingReleaseOpening,
  type SendingReleaseOpening,
} from "../../src/index.js";

const opening: SendingReleaseOpening = {
  providerCampaignId: "provider-campaign-one",
  sendingInboxId: "mailbox-one",
  desiredGeneration: 4,
  openBatchIds: [],
  outstandingFollowUps: 0,
  queuedEligible: 6,
  remainingCapacity: 10,
  currentLedgerDay: "2026-09-14",
  dayAuthorized: true,
  openingState: "open",
};

function at(overrides: Partial<SendingReleaseOpening>): SendingReleaseOpening {
  return { ...opening, ...overrides };
}

describe("planSendingReleaseOpening", () => {
  it("plans a release sized to the smaller of demand and headroom", () => {
    expect(planSendingReleaseOpening(at({}))).toEqual({
      steps: [{ action: "release", capacity: 6 }],
      exit: null,
    });
    expect(
      planSendingReleaseOpening(
        at({ queuedEligible: 40, remainingCapacity: 3 }),
      ),
    ).toEqual({ steps: [{ action: "release", capacity: 3 }], exit: null });
  });

  describe("recovery before fresh demand", () => {
    it("recovers every open batch, in order, by identity", () => {
      const plan = planSendingReleaseOpening(
        at({ openBatchIds: ["batch-a", "batch-b", "batch-c"] }),
      );
      expect(plan.steps).toEqual([
        { action: "recover_batch", batchId: "batch-a" },
        { action: "recover_batch", batchId: "batch-b" },
        { action: "recover_batch", batchId: "batch-c" },
        { action: "release", capacity: 6 },
      ]);
    });

    it.each([
      ["no measured day", { currentLedgerDay: null }, "no_measured_day"],
      [
        "an unauthorized day",
        { dayAuthorized: false, openingState: "day_not_authorized" as const },
        "day_not_authorized",
      ],
      [
        "a closed window",
        { openingState: "outside_window" as const },
        "outside_window",
      ],
      ["an empty queue", { queuedEligible: 0 }, "empty_queue"],
      ["spent capacity", { remainingCapacity: 0 }, "no_capacity"],
      [
        "a halted mailbox",
        { openingState: "mailbox_not_releasable" as const },
        "mailbox_not_releasable",
      ],
    ])(
      "still recovers an open batch despite %s",
      (_label, overrides, expected) => {
        const plan = planSendingReleaseOpening(
          at({ openBatchIds: ["batch-a"], ...overrides }),
        );
        // The exit ends fresh demand. It does not end the opening, and an
        // unfinished batch is a liability that outlives the reason for it.
        expect(plan.exit).toBe(expected);
        expect(plan.steps).toContainEqual({
          action: "recover_batch",
          batchId: "batch-a",
        });
        expect(plan.steps).not.toContainEqual(
          expect.objectContaining({ action: "release" }),
        );
      },
    );
  });

  describe("day renewal before the demand short circuits", () => {
    it("renews for outstanding follow-ups with an empty queue and no capacity", () => {
      // The load-bearing case. Nothing is eligible and the allowance is spent,
      // so a worker that checked demand first would exit before renewing the
      // day the already-enrolled follow-ups need.
      const plan = planSendingReleaseOpening(
        at({
          outstandingFollowUps: 5,
          queuedEligible: 0,
          remainingCapacity: 0,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      );
      expect(plan.steps).toEqual([
        { action: "renew_day", ledgerDay: "2026-09-14" },
      ]);
      expect(plan.exit).toBe("day_not_authorized");
    });

    it("renews for new demand alone, with no follow-ups outstanding", () => {
      const plan = planSendingReleaseOpening(
        at({
          outstandingFollowUps: 0,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      );
      expect(plan.steps).toContainEqual({
        action: "renew_day",
        ledgerDay: "2026-09-14",
      });
    });

    it("does not renew when the authorization already stands", () => {
      expect(
        planSendingReleaseOpening(at({ outstandingFollowUps: 9 })).steps,
      ).not.toContainEqual(expect.objectContaining({ action: "renew_day" }));
    });

    it("does not renew when the campaign owes nothing at all", () => {
      // Renewal serves work. A campaign with neither queue nor obligation is
      // not a reason to pin a day.
      const plan = planSendingReleaseOpening(
        at({
          outstandingFollowUps: 0,
          queuedEligible: 0,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      );
      expect(plan.steps).toEqual([]);
      expect(plan.exit).toBe("day_not_authorized");
    });

    it("does not renew a day the ledger never measured", () => {
      const plan = planSendingReleaseOpening(
        at({ currentLedgerDay: null, outstandingFollowUps: 4 }),
      );
      expect(plan.steps).toEqual([]);
      expect(plan.exit).toBe("no_measured_day");
    });

    it("orders recovery before renewal", () => {
      const plan = planSendingReleaseOpening(
        at({
          openBatchIds: ["batch-a"],
          outstandingFollowUps: 3,
          queuedEligible: 0,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      );
      expect(plan.steps.map((step) => step.action)).toEqual([
        "recover_batch",
        "renew_day",
      ]);
    });
  });

  describe("unmeasured capacity is not spent capacity", () => {
    it("refuses an unmeasured day rather than reading it as headroom", () => {
      // The ledger keeps its counts nullable precisely so "no room left" and
      // "we cannot prove what has been sent" stay different facts.
      const plan = planSendingReleaseOpening(
        at({
          remainingCapacity: null,
          openingState: "day_evidence_incomplete",
        }),
      );
      expect(plan.exit).toBe("day_evidence_incomplete");
      expect(plan.steps).not.toContainEqual(
        expect.objectContaining({ action: "release" }),
      );
    });

    it("refuses null capacity even when the state claims the day is open", () => {
      // An impossible combination, refused rather than reconciled: the safe
      // reading of a contradiction is not to send.
      expect(
        planSendingReleaseOpening(at({ remainingCapacity: null })).exit,
      ).toBe("day_evidence_incomplete");
    });

    it("distinguishes a spent day from an unmeasured one", () => {
      expect(planSendingReleaseOpening(at({ remainingCapacity: 0 })).exit).toBe(
        "no_capacity",
      );
      expect(
        planSendingReleaseOpening(at({ remainingCapacity: null })).exit,
      ).toBe("day_evidence_incomplete");
    });
  });

  describe("exits", () => {
    it("reports the database's own verdict rather than a second derivation", () => {
      for (const state of [
        "role_not_found",
        "campaign_not_live",
        "mailbox_not_releasable",
        "outside_window",
      ] as const) {
        expect(
          planSendingReleaseOpening(at({ openingState: state })).exit,
        ).toBe(state);
      }
    });

    it.each([
      [{ providerCampaignId: " " }],
      [{ sendingInboxId: "" }],
      [{ desiredGeneration: 0 }],
      [{ openBatchIds: ["batch-a", ""] }],
      [{ queuedEligible: -1 }],
      [{ remainingCapacity: 1.5 }],
      [{ outstandingFollowUps: Number.NaN }],
      [{ openingState: "probably_fine" as never }],
    ])("refuses invalid input %j without planning anything", (overrides) => {
      expect(planSendingReleaseOpening(at(overrides))).toEqual({
        steps: [],
        exit: "invalid_input",
      });
    });
  });
});
