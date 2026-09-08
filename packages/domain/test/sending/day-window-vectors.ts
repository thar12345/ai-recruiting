import type { SendingDayPolicy } from "../../src/index.js";

/**
 * The one description of Provena's canonical sending day.
 *
 * Two implementations resolve a policy day to an instant: this package's
 * `resolveSendingDayWindow`, and the SQL `private.sending_day_window` that M8
 * writes ledger rows with. They must agree exactly, because the ledger reader
 * rejects any row whose bounds are not what the domain would have computed.
 *
 * These vectors are therefore consumed by both. The pgTAP half of suite 44 is
 * generated from this module rather than transcribed from it, and a test
 * asserts the checked suite still matches what generating it now would
 * produce — so a vector edited on one side alone fails rather than drifting.
 */
export const dayWindowPolicy: SendingDayPolicy = Object.freeze({
  dailyCap: 30,
  rampStart: 10,
  rampIncrement: 4,
  rampRestartDays: 7,
  timeZone: "America/Chicago",
  weekdays: Object.freeze([1, 2, 3, 4, 5]),
  windowStartMinute: 480,
  windowEndMinute: 960,
});

/** Open weekdays either side of both 2026 transitions, in UTC. */
export const dayWindowVectors: readonly Readonly<{
  day: string;
  opensAt: string;
  closesAt: string;
}>[] = Object.freeze([
  Object.freeze({
    day: "2026-03-06",
    opensAt: "2026-03-06T14:00:00Z",
    closesAt: "2026-03-06T22:00:00Z",
  }),
  Object.freeze({
    day: "2026-03-09",
    opensAt: "2026-03-09T13:00:00Z",
    closesAt: "2026-03-09T21:00:00Z",
  }),
  Object.freeze({
    day: "2026-10-30",
    opensAt: "2026-10-30T13:00:00Z",
    closesAt: "2026-10-30T21:00:00Z",
  }),
  Object.freeze({
    day: "2026-11-02",
    opensAt: "2026-11-02T14:00:00Z",
    closesAt: "2026-11-02T22:00:00Z",
  }),
]);

/**
 * Wall-clock minutes a transition skipped or repeated. Neither names one
 * instant, so both must be refused rather than resolved to a plausible offset.
 */
export const dayWindowRefusalVectors: readonly Readonly<{
  day: string;
  minute: number;
  transition: string;
}>[] = Object.freeze([
  Object.freeze({
    day: "2026-03-08",
    minute: 150,
    transition: "02:30 never happens on the spring transition",
  }),
  Object.freeze({
    day: "2026-11-01",
    minute: 90,
    transition: "01:30 happens twice on the autumn transition",
  }),
]);

/** A transition day's window is shorter or longer than its wall-clock span. */
export const dayWindowSpanVectors: readonly Readonly<{
  day: string;
  startMinute: number;
  endMinute: number;
  hours: number;
}>[] = Object.freeze([
  Object.freeze({
    day: "2026-03-08",
    startMinute: 60,
    endMinute: 240,
    hours: 2,
  }),
  Object.freeze({
    day: "2026-11-01",
    startMinute: 0,
    endMinute: 240,
    hours: 5,
  }),
]);
