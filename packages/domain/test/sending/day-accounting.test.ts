import { describe, expect, it } from "vitest";
import {
  accountForSendingDay,
  deriveSendingDayAllowance,
  estimateSendingDrain,
  projectSendingExecutionDays,
  type SendingExecutionObligation,
  type SendingPhysicalSend,
} from "../../src/index.js";
import { available, history, policy, sends } from "./support.js";

const day = "2026-09-14";
const observedThrough = new Date(`${day}T20:00:00Z`);
const obligation = (
  executionId: string,
  plannedDay = day,
): SendingExecutionObligation => ({
  executionId,
  plannedDay,
  state: "scheduled",
});
const account = (
  facts: readonly SendingPhysicalSend[],
  obligations: readonly SendingExecutionObligation[] = [],
  totalAllowance = 30,
) =>
  accountForSendingDay({
    policyDay: day,
    timeZone: policy.timeZone,
    totalAllowance,
    observedThrough,
    actualSendsComplete: true,
    obligationsComplete: true,
    sends: facts,
    obligations,
  });

describe("distinct actual sends and outstanding execution obligations", () => {
  it.each([
    [30, 12, 18],
    [10, 6, 4],
    [5, 12, 0],
    [0, 12, 0],
  ])("keeps total %i with %i sent and headroom %i", (total, sent, headroom) => {
    expect(available(account(sends(sent), [], total))).toMatchObject({
      totalAllowance: total,
      sentCount: sent,
      admissionHeadroom: headroom,
      overAllowance: sent > total,
    });
  });
  it("counts a scheduled step-1 release and its later send as one debit", () => {
    const reserved = [obligation("execution-0")];
    expect(available(account([], reserved))).toMatchObject({
      committedCount: 1,
      outstandingCount: 1,
      admissionHeadroom: 29,
    });
    expect(available(account(sends(1), reserved))).toMatchObject({
      committedCount: 1,
      outstandingCount: 0,
      sentCount: 1,
      admissionHeadroom: 29,
    });
  });
  it("retains unresolved adds and overdue obligations until a send or definite refusal proves the outcome", () => {
    expect(
      available(
        account(
          [],
          [
            { ...obligation("ambiguous", "2026-09-11"), state: "ambiguous" },
            obligation("due"),
            obligation("future", "2026-09-15"),
            { ...obligation("refused"), state: "definitely_refused" },
          ],
        ),
      ),
    ).toMatchObject({
      committedCount: 2,
      outstandingCount: 2,
      ambiguousCount: 1,
    });
    expect(
      available(
        account(sends(1, "2026-09-11"), [
          obligation("execution-0", "2026-09-11"),
        ]),
      ),
    ).toMatchObject({ committedCount: 0 });
  });
  it("counts distinct physical sends even if an execution was accidentally sent twice", () => {
    const first = sends(1)[0];
    if (first === undefined) throw new Error("Synthetic send missing");
    expect(
      available(
        account(
          [first, { ...first, sendId: "second-physical-send" }],
          [obligation("execution-0")],
        ),
      ),
    ).toMatchObject({ sentCount: 2, committedCount: 2, admissionHeadroom: 28 });
  });
  it("does not guess which obligation an unattributed physical send consumed", () => {
    const facts = sends(1).map((fact) => ({ ...fact, executionId: null }));
    expect(
      available(account(facts, [obligation("execution-0")])),
    ).toMatchObject({ committedCount: 2, sentCount: 1, outstandingCount: 1 });
  });
  it("uses actual policy day and execution planned day for carryover", () => {
    const facts = sends(1, day, "2026-09-11");
    expect(available(account(facts))).toMatchObject({
      sentCount: 1,
      carriedOverCount: 1,
      admissionHeadroom: 29,
    });
    expect(
      available(
        account(
          facts.map((fact) => ({
            ...fact,
            occurredAt: new Date("2026-09-14T04:59:59Z"),
          })),
        ),
      ),
    ).toMatchObject({ sentCount: 0, carriedOverCount: 0 });
    expect(
      available(
        account(
          facts.map((fact) => ({
            ...fact,
            occurredAt: new Date("2026-09-14T05:00:00Z"),
          })),
        ),
      ),
    ).toMatchObject({ sentCount: 1, carriedOverCount: 1 });
  });
  it("keeps unknown planned dates visible without dropping actual spend", () => {
    const facts = sends(12).map((fact) => ({ ...fact, plannedDay: null }));
    expect(available(account(facts))).toMatchObject({
      sentCount: 12,
      admissionHeadroom: 18,
      carriedOverCount: 0,
      carryOverComplete: false,
    });
    expect(available(account(sends(12)))).toMatchObject({
      carryOverComplete: true,
    });
  });
  it("refuses unknown coverage, contradictory identities, future evidence and conflicting obligation states", () => {
    const base = {
      policyDay: day,
      timeZone: policy.timeZone,
      totalAllowance: 30,
      observedThrough,
      actualSendsComplete: true,
      obligationsComplete: true,
      sends: [],
      obligations: [],
    };
    expect(
      accountForSendingDay({ ...base, actualSendsComplete: false }),
    ).toMatchObject({ reason: "evidence_incomplete" });
    expect(
      accountForSendingDay({ ...base, obligationsComplete: false }),
    ).toMatchObject({ reason: "evidence_incomplete" });
    expect(
      accountForSendingDay({
        ...base,
        observedThrough: new Date("2026-09-13T20:00:00Z"),
      }),
    ).toMatchObject({ reason: "evidence_incomplete" });
    const facts = sends(1);
    expect(
      account([
        ...facts,
        ...facts.map((fact) => ({ ...fact, executionId: "changed" })),
      ]),
    ).toMatchObject({ reason: "evidence_conflict" });
    expect(account(sends(1, "2026-09-15"))).toMatchObject({
      reason: "evidence_conflict",
    });
    expect(
      account(facts, [
        { ...obligation("execution-0"), state: "definitely_refused" },
      ]),
    ).toMatchObject({ reason: "evidence_conflict" });
    expect(
      account(
        [],
        [obligation("same"), { ...obligation("same"), state: "ambiguous" }],
      ),
    ).toMatchObject({ reason: "evidence_conflict" });
    expect(account([], [], -1)).toMatchObject({ reason: "invalid_accounting" });
  });
  it.each(Array.from({ length: 51 }, (_, size) => size))(
    "preserves replay/order and admission room as %i reserved executions become sent",
    (size) => {
      const reserved = Array.from({ length: size }, (_, index) =>
        obligation(`execution-${index}`),
      );
      const expected = available(account([], reserved));
      for (let sent = 0; sent <= size; sent += 1) {
        const facts = sends(sent);
        const baseline = account(facts, reserved);
        const result = available(baseline);
        expect(result.committedCount).toBe(size);
        expect(result.admissionHeadroom).toBe(expected.admissionHeadroom);
        expect(
          account(
            [...facts, ...facts].toReversed(),
            [...reserved, ...reserved].toReversed(),
          ),
        ).toEqual(baseline);
      }
    },
  );
  it("headroom cannot increase when a new physical send or unresolved obligation is added", () => {
    for (let size = 0; size <= 40; size += 1) {
      const before = available(account(sends(size)));
      expect(
        available(account(sends(size + 1))).admissionHeadroom,
      ).toBeLessThanOrEqual(before.admissionHeadroom);
      expect(
        available(
          account(sends(size), [
            { ...obligation("uncertain"), state: "ambiguous" },
          ]),
        ).admissionHeadroom,
      ).toBeLessThanOrEqual(before.admissionHeadroom);
    }
  });
});

describe("five rejected release-only enforcement inferences (synthetic, not provider observations)", () => {
  it("detects 36 second-Monday obligations for 50 members released 10/14/18/8 at offsets 0/3/7", () => {
    const cohorts = [
      { startDay: "2026-09-07", count: 10 },
      { startDay: "2026-09-08", count: 14 },
      { startDay: "2026-09-09", count: 18 },
      { startDay: "2026-09-10", count: 8 },
    ];
    const due = cohorts.flatMap((cohort, cohortIndex) =>
      available(
        projectSendingExecutionDays({
          ...cohort,
          dayOffsets: [0, 3, 7],
          policy,
        }),
      ).flatMap((plannedDay, position) =>
        plannedDay !== day
          ? []
          : Array.from({ length: cohort.count }, (_, member) =>
              obligation(
                `cohort-${cohortIndex}/member-${member}/step-${position}`,
                plannedDay,
              ),
            ),
      ),
    );
    expect(available(account([], due))).toMatchObject({
      committedCount: 36,
      overbooked: true,
      admissionHeadroom: 0,
    });
  });
  it("keeps all 30 debits after ten due follow-ups become sent alongside twenty admitted first emails", () => {
    const reserved = Array.from({ length: 30 }, (_, index) =>
      obligation(`execution-${index}`),
    );
    expect(available(account(sends(10), reserved))).toMatchObject({
      committedCount: 30,
      admissionHeadroom: 0,
    });
    // The removed formula would falsely allow another ten; model records 40.
    expect(
      available(
        account(sends(10), [
          ...reserved,
          ...Array.from({ length: 10 }, (_, index) =>
            obligation(`extra-${index}`),
          ),
        ]),
      ),
    ).toMatchObject({ committedCount: 40, overbooked: true });
  });
  it("counts twenty delayed sends plus today's thirty as fifty physically today", () => {
    const delayed = sends(20, day, "2026-09-13");
    const today = sends(30).map((fact) => ({
      ...fact,
      sendId: `today-${fact.sendId}`,
      executionId: `today-${fact.executionId}`,
    }));
    expect(available(account([...delayed, ...today]))).toMatchObject({
      sentCount: 50,
      carriedOverCount: 20,
      overAllowance: true,
      admissionHeadroom: 0,
    });
  });
  it("finds thirty outstanding steps overbooked after a seven-zero-day restart to ten", () => {
    const evidence = [
      ...history("2026-09-03", 4),
      ...history("2026-09-07", 7, false),
    ];
    const restarted = available(
      deriveSendingDayAllowance({
        policy,
        policyDay: day,
        firstPossibleSendDay: "2026-09-03",
        history: evidence,
        providerReportedCap: null,
      }),
    );
    expect(restarted.totalAllowance).toBe(10);
    const reserved = Array.from({ length: 30 }, (_, index) =>
      obligation(`remaining-${index}`),
    );
    expect(
      available(account([], reserved, restarted.totalAllowance)),
    ).toMatchObject({ overbooked: true, admissionHeadroom: 0 });
  });
  it("detects paused edits that converge forty future steps without any new release", () => {
    const futureDays = available(
      projectSendingExecutionDays({
        startDay: "2026-09-09",
        dayOffsets: [0, 4, 5],
        policy,
      }),
    );
    const due = futureDays.flatMap((plannedDay, position) =>
      position === 0
        ? []
        : Array.from({ length: 20 }, (_, member) =>
            obligation(`member-${member}/remaining-${position}`, plannedDay),
          ),
    );
    expect(available(account([], due))).toMatchObject({
      committedCount: 40,
      overbooked: true,
      admissionHeadroom: 0,
    });
  });
});

describe("conditional queue drain estimate", () => {
  it("uses feasible per-day capacity, skips zero days and marks a conditional final day", () => {
    expect(
      available(
        estimateSendingDrain({
          remainingEmails: 24,
          horizon: {
            state: "feasible",
            days: [
              { policyDay: "2026-09-11", queuedEmailCapacity: 10 },
              { policyDay: "2026-09-12", queuedEmailCapacity: 0 },
              { policyDay: "2026-09-14", queuedEmailCapacity: 14 },
            ],
          },
        }),
      ),
    ).toEqual({ sendingDays: 2, lastEstimatedDay: "2026-09-14" });
    expect(
      available(
        estimateSendingDrain({
          remainingEmails: 0,
          horizon: { state: "feasible", days: [] },
        }),
      ),
    ).toEqual({ sendingDays: 0, lastEstimatedDay: null });
  });
  it("offers no completion promise for unknown, overbooked, zero or too-short capacity", () => {
    expect(
      estimateSendingDrain({
        remainingEmails: 20,
        horizon: { state: "incomplete" },
      }),
    ).toMatchObject({ reason: "horizon_incomplete" });
    expect(
      estimateSendingDrain({
        remainingEmails: 20,
        horizon: { state: "overbooked" },
      }),
    ).toMatchObject({ reason: "horizon_overbooked" });
    expect(
      estimateSendingDrain({
        remainingEmails: 20,
        horizon: {
          state: "feasible",
          days: [{ policyDay: day, queuedEmailCapacity: 0 }],
        },
      }),
    ).toMatchObject({ reason: "no_capacity" });
    expect(
      estimateSendingDrain({
        remainingEmails: 20,
        horizon: {
          state: "feasible",
          days: [{ policyDay: day, queuedEmailCapacity: 10 }],
        },
      }),
    ).toMatchObject({ reason: "horizon_incomplete" });
    expect(
      estimateSendingDrain({
        remainingEmails: 20,
        horizon: {
          state: "feasible",
          days: [
            { policyDay: day, queuedEmailCapacity: 20 },
            { policyDay: day, queuedEmailCapacity: 20 },
          ],
        },
      }),
    ).toMatchObject({ reason: "invalid_accounting" });
  });
});
