import { describe, expect, it } from "vitest";
import {
  addSendingCalendarDays,
  deriveSendingDayAllowance,
  nextSendingWindow,
  parseSendingDayPolicy,
  projectSendingExecutionDays,
  resolveSendingDayWindow,
  sendingPolicyDayAt,
  type SendingHistoryDay,
} from "../../src/index.js";
import {
  dayWindowRefusalVectors,
  dayWindowVectors,
} from "./day-window-vectors.js";
import { available, dayAfter, history, policy } from "./support.js";

const allowance = (
  day: string,
  evidence: readonly SendingHistoryDay[],
  providerReportedCap: number | null = null,
) =>
  deriveSendingDayAllowance({
    policy,
    policyDay: day,
    firstPossibleSendDay: "2026-09-07",
    history: evidence,
    providerReportedCap,
  });

describe("stored sending policy inputs", () => {
  it("requires a complete explicit policy and makes a defensive immutable copy", () => {
    const weekdays = [5, 4, 3, 2, 1];
    const result = available(parseSendingDayPolicy({ ...policy, weekdays }));
    weekdays.push(7);
    expect(result.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.weekdays)).toBe(true);
    expect(parseSendingDayPolicy({})).toMatchObject({
      status: "unavailable",
      reason: "invalid_policy",
    });
  });
  it.each([
    { dailyCap: 0 },
    { dailyCap: Number.MAX_SAFE_INTEGER + 1 },
    { rampStart: 31 },
    { rampIncrement: 0 },
    { rampRestartDays: 0 },
    { weekdays: [] },
    { weekdays: [1, 1] },
    { weekdays: [8] },
    { timeZone: "not/a-zone" },
    { windowStartMinute: 960 },
    { windowEndMinute: 1441 },
    { dailyCap: Number.NaN },
    { extra: "unrecognized" },
  ])("refuses invalid or incomplete configuration %j", (change) => {
    expect(parseSendingDayPolicy({ ...policy, ...change })).toMatchObject({
      status: "unavailable",
    });
  });
});

describe("daily allowance and evidence", () => {
  it("advances 10,14,18,22,26,30 across six sending days and then stays capped", () => {
    const days = [
      "2026-09-07",
      "2026-09-08",
      "2026-09-09",
      "2026-09-10",
      "2026-09-11",
      "2026-09-14",
      "2026-09-15",
    ];
    const values = days.map(
      (day) =>
        available(
          allowance(
            day,
            history(
              "2026-09-07",
              Math.round(
                (Date.parse(day) - Date.parse("2026-09-07")) / 86_400_000,
              ),
            ),
          ),
        ).totalAllowance,
    );
    expect(values).toEqual([10, 14, 18, 22, 26, 30, 30]);
  });
  it("does not ramp before a first actual send, or ramp a second time within a day", () => {
    expect(
      available(allowance("2026-09-11", history("2026-09-07", 4, false)))
        .rampDay,
    ).toBe(1);
    const previous = history("2026-09-07", 1);
    expect(allowance("2026-09-08", previous)).toEqual(
      allowance("2026-09-08", [...previous, ...previous]),
    );
    expect(
      allowance("2026-09-08", [...previous, ...history("2026-09-08", 1)]),
    ).toMatchObject({ reason: "history_conflict" });
  });
  it("has no positive allowance on a closed weekday", () => {
    expect(
      available(allowance("2026-09-12", history("2026-09-07", 5)))
        .totalAllowance,
    ).toBe(0);
    expect(
      available(allowance("2026-09-14", history("2026-09-07", 7)))
        .totalAllowance,
    ).toBe(30);
  });
  it("advances a positive-allowance sending day even when it had zero actual sends", () => {
    const evidence = history("2026-09-07", 2);
    evidence[1] = {
      day: "2026-09-08",
      complete: true,
      allowance: 14,
      sentCount: 0,
    };
    expect(available(allowance("2026-09-09", evidence))).toMatchObject({
      rampDay: 3,
      totalAllowance: 18,
    });
  });
  it("does not advance a zero-allowance pause, or restart a short pause", () => {
    const evidence = history("2026-09-07", 3).map((row, index) =>
      index === 0 ? row : { ...row, allowance: 0, sentCount: 0 },
    );
    expect(available(allowance("2026-09-10", evidence))).toMatchObject({
      rampDay: 2,
      totalAllowance: 14,
      restarted: false,
    });
  });
  it("restarts after seven confirmed zero calendar days, including weekends", () => {
    const evidence = [
      ...history("2026-09-07", 4),
      ...history("2026-09-11", 7, false),
    ];
    expect(available(allowance("2026-09-18", evidence))).toMatchObject({
      totalAllowance: 10,
      rampDay: 1,
      confirmedZeroDays: 7,
      restarted: true,
    });
    const shorter = [
      ...history("2026-09-07", 4),
      ...history("2026-09-11", 6, false),
    ];
    expect(available(allowance("2026-09-17", shorter))).toMatchObject({
      restarted: false,
      totalAllowance: 30,
    });
    const afterRestart = [
      ...evidence,
      { day: "2026-09-18", complete: true, allowance: 10, sentCount: 2 },
      ...history("2026-09-19", 2, false),
    ];
    expect(available(allowance("2026-09-21", afterRestart))).toMatchObject({
      rampDay: 2,
      totalAllowance: 14,
      restarted: false,
    });
  });
  it("never substitutes a missing or unknown day for zero and rejects contradictory replays", () => {
    const evidence = history("2026-09-07", 11);
    expect(
      allowance(
        "2026-09-18",
        evidence.filter((row) => row.day !== "2026-09-12"),
      ),
    ).toMatchObject({ reason: "history_incomplete" });
    expect(
      allowance(
        "2026-09-18",
        evidence.map((row) =>
          row.day === "2026-09-12" ? { ...row, complete: false } : row,
        ),
      ),
    ).toMatchObject({ reason: "history_incomplete" });
    expect(
      allowance("2026-09-18", [
        ...evidence,
        { day: "2026-09-07", complete: true, allowance: 10, sentCount: 100 },
      ]),
    ).toMatchObject({ reason: "history_conflict" });
  });
  it("honors every lower reported cap without raising the Provena ramp", () => {
    for (let cap = 0; cap <= 80; cap += 1) {
      expect(
        available(allowance("2026-09-08", history("2026-09-07", 1), cap))
          .totalAllowance,
      ).toBe(Math.min(14, cap));
    }
    expect(allowance("2026-09-08", history("2026-09-07", 1), -1)).toMatchObject(
      { reason: "invalid_policy" },
    );
  });
  it("is independent of input ordering and scales safely over many calendar days", () => {
    for (let length = 0; length < 100; length += 1) {
      const evidence = history("2026-09-07", length);
      expect(
        allowance(dayAfter("2026-09-07", length), evidence.toReversed()),
      ).toEqual(allowance(dayAfter("2026-09-07", length), evidence));
    }
  });
});

describe("policy timezone, windows and calendar projections", () => {
  it.each(dayWindowVectors)(
    "resolves $day independently of process timezone",
    ({ day, opensAt, closesAt }) => {
      expect(available(resolveSendingDayWindow(day, policy))).toMatchObject({
        opensAt: Date.parse(opensAt),
        closesAt: Date.parse(closesAt),
      });
    },
  );
  it("uses the policy day rather than the UTC date at midnight", () => {
    expect(
      available(
        sendingPolicyDayAt(
          new Date("2026-09-08T04:59:59.999Z"),
          policy.timeZone,
        ),
      ),
    ).toBe("2026-09-07");
    expect(
      available(
        sendingPolicyDayAt(new Date("2026-09-08T05:00:00Z"), policy.timeZone),
      ),
    ).toBe("2026-09-08");
    expect(addSendingCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addSendingCalendarDays("2026-02-29", 1)).toBeNull();
    expect(
      sendingPolicyDayAt(new Date(Number.NaN), policy.timeZone),
    ).toMatchObject({ reason: "invalid_time" });
  });
  it("includes opening, excludes closing and preserves only the remaining current-day time", () => {
    const opening = Date.parse("2026-09-07T13:00:00Z");
    const closing = Date.parse("2026-09-07T21:00:00Z");
    expect(
      available(nextSendingWindow(new Date(opening - 1), policy)).startsAt,
    ).toBe(opening);
    expect(
      available(nextSendingWindow(new Date(opening), policy)).startsAt,
    ).toBe(opening);
    expect(
      available(nextSendingWindow(new Date(closing - 1), policy)),
    ).toMatchObject({
      startsAt: closing - 1,
      window: { policyDay: "2026-09-07" },
    });
    expect(
      available(nextSendingWindow(new Date(closing), policy)),
    ).toMatchObject({
      startsAt: Date.parse("2026-09-08T13:00:00Z"),
      window: { policyDay: "2026-09-08" },
    });
  });
  it("moves Friday closing to Monday through the spring and fall clock changes", () => {
    expect(
      available(nextSendingWindow(new Date("2026-03-06T22:00:00Z"), policy))
        .startsAt,
    ).toBe(Date.parse("2026-03-09T13:00:00Z"));
    expect(
      available(nextSendingWindow(new Date("2026-10-30T21:00:00Z"), policy))
        .startsAt,
    ).toBe(Date.parse("2026-11-02T14:00:00Z"));
    expect(available(resolveSendingDayWindow("2026-09-12", policy))).toBeNull();
  });
  it("refuses nonexistent and repeated wall-clock bounds rather than guessing an offset", () => {
    const sunday = { ...policy, weekdays: [7] };
    for (const { day, minute } of dayWindowRefusalVectors) {
      expect(
        resolveSendingDayWindow(day, {
          ...sunday,
          windowStartMinute: minute,
        }),
      ).toMatchObject({ reason: "ambiguous_window" });
    }
    const spring = available(
      resolveSendingDayWindow("2026-03-08", {
        ...sunday,
        windowStartMinute: 60,
        windowEndMinute: 240,
      }),
    );
    expect(spring === null ? null : spring.closesAt - spring.opensAt).toBe(
      2 * 3_600_000,
    );
    const fall = available(
      resolveSendingDayWindow("2026-11-01", {
        ...sunday,
        windowStartMinute: 0,
        windowEndMinute: 240,
      }),
    );
    expect(fall === null ? null : fall.closesAt - fall.opensAt).toBe(
      5 * 3_600_000,
    );
  });
  it("projects weekend convergence and a changed paused-copy horizon explicitly", () => {
    expect(
      available(
        projectSendingExecutionDays({
          startDay: "2026-09-09",
          dayOffsets: [0, 3, 7],
          policy,
        }),
      ),
    ).toEqual(["2026-09-09", "2026-09-14", "2026-09-16"]);
    expect(
      available(
        projectSendingExecutionDays({
          startDay: "2026-09-09",
          dayOffsets: [0, 4, 5],
          policy,
        }),
      ),
    ).toEqual(["2026-09-09", "2026-09-14", "2026-09-14"]);
    expect(
      projectSendingExecutionDays({
        startDay: "2026-09-09",
        dayOffsets: [0, 3, 3],
        policy,
      }),
    ).toMatchObject({ status: "unavailable" });
    expect(
      projectSendingExecutionDays({
        startDay: "2026-09-12",
        dayOffsets: [0, 3, 7],
        policy,
      }),
    ).toMatchObject({ reason: "invalid_day" });
  });
});

describe("seven-day provider capacity", () => {
  const expanded = {
    ...policy,
    dailyCap: 150,
    rampStart: 150,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    windowStartMinute: 480,
    windowEndMinute: 1140,
  };
  it.each(["2026-10-24", "2026-10-25", "2026-11-01", "2027-03-14"])(
    "opens %s at 9am and closes at 8pm Toronto including DST weekends",
    (day) => {
      const window = available(resolveSendingDayWindow(day, expanded));
      expect(window).not.toBeNull();
      const clock = new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/Toronto",
        hour: "2-digit",
        minute: "2-digit",
      });
      expect(clock.format(window!.opensAt)).toBe("09:00");
      expect(clock.format(window!.closesAt)).toBe("20:00");
      expect(
        available(
          deriveSendingDayAllowance({
            policy: expanded,
            policyDay: day,
            firstPossibleSendDay: day,
            history: [],
            providerReportedCap: 150,
          }),
        ).totalAllowance,
      ).toBe(150);
      expect(
        available(
          deriveSendingDayAllowance({
            policy: expanded,
            policyDay: day,
            firstPossibleSendDay: day,
            history: [],
            providerReportedCap: 30,
          }),
        ).totalAllowance,
      ).toBe(30);
    },
  );
});
