/**
 * How often a long-running page asks about work in flight, by how long it has
 * been asking without a new watched fact: every two seconds for the first eight
 * minutes (what a search usually takes), every five until twenty, then every
 * ten, so a long run keeps updating without a request every two seconds for an
 * hour.
 */
const pollSchedule: readonly Readonly<{
  everyMilliseconds: number;
  untilMilliseconds: number;
}>[] = [
  { everyMilliseconds: 2_000, untilMilliseconds: 8 * 60_000 },
  { everyMilliseconds: 5_000, untilMilliseconds: 20 * 60_000 },
];

const slowestPollIntervalMilliseconds = 10_000;

/** Work that polled this long with no new watched fact is stuck, not slow. */
export const pollingCeilingMilliseconds = 2 * 60 * 60_000;

export function pollIntervalMilliseconds(polledMilliseconds: number): number {
  const stage = pollSchedule.find(
    ({ untilMilliseconds }) => polledMilliseconds < untilMilliseconds,
  );
  return stage?.everyMilliseconds ?? slowestPollIntervalMilliseconds;
}
