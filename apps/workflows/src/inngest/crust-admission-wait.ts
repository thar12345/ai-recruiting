/**
 * Crust pacing is one account-wide token gate plus per-endpoint permits,
 * shared by Search, indexed preflight, pool and signal probes, company facts
 * and discovery. A provider Retry-After can hold all of them for a minute or
 * more while an admission reports only a short fixed hint, so consecutive
 * waits back off to these floors: a bounded wait budget then outlasts a
 * cooldown instead of being spent on two-second retries.
 */
const consecutiveWaitFloorSeconds = Object.freeze([0, 5, 15, 30, 65, 125]);

/** Seconds to sleep outside any step before re-entering the same admission. */
export function crustAdmissionWaitSeconds(
  consecutiveWait: number,
  retryAfterMs: unknown,
  maximumSeconds = 125,
): number {
  const hinted =
    Number.isSafeInteger(retryAfterMs) && (retryAfterMs as number) > 0
      ? Math.ceil((retryAfterMs as number) / 1000)
      : 5;
  const floor =
    consecutiveWaitFloorSeconds[
      Math.min(
        Math.max(0, Math.trunc(consecutiveWait)),
        consecutiveWaitFloorSeconds.length - 1,
      )
    ] ?? 0;
  return Math.min(maximumSeconds, Math.max(hinted, floor));
}
