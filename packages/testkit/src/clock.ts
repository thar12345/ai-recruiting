/**
 * A clock the tests own. Every durable-dispatch rule is a statement about time —
 * a lease, a backoff, an eligibility window — so tests that used the wall clock
 * would either be slow or be flaky, and both failure modes look like the code
 * being wrong.
 */
export class TestClock {
  #instant: number;

  constructor(start: Date) {
    this.#instant = start.getTime();
  }

  now(): Date {
    return new Date(this.#instant);
  }

  advanceMs(milliseconds: number): Date {
    this.#instant += milliseconds;
    return this.now();
  }
}

/**
 * Deterministic UUIDs. The outbox derives its retry jitter from a row's UUID, so
 * a random identifier would make a scheduling assertion unreproducible.
 */
export function testUuid(seed: number): string {
  const hex = seed.toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4000-8000-${hex.padStart(12, "0")}`;
}
