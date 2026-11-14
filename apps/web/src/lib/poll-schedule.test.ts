import { describe, expect, it } from "vitest";

import {
  pollIntervalMilliseconds,
  pollingCeilingMilliseconds,
} from "./poll-schedule";

const minute = 60_000;

describe("the poll schedule", () => {
  it("asks every two seconds for the first eight minutes", () => {
    expect(pollIntervalMilliseconds(0)).toBe(2_000);
    expect(pollIntervalMilliseconds(8 * minute - 1)).toBe(2_000);
  });

  it("asks every five seconds until twenty minutes", () => {
    expect(pollIntervalMilliseconds(8 * minute)).toBe(5_000);
    expect(pollIntervalMilliseconds(20 * minute - 1)).toBe(5_000);
  });

  it("asks every ten seconds after that", () => {
    expect(pollIntervalMilliseconds(20 * minute)).toBe(10_000);
    expect(pollIntervalMilliseconds(pollingCeilingMilliseconds)).toBe(10_000);
  });

  it("gives up after two hours", () => {
    expect(pollingCeilingMilliseconds).toBe(2 * 60 * minute);
  });
});
