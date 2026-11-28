// @vitest-environment node

import { describe, expect, it } from "vitest";

import { threadDay } from "./email-thread-time";

const asOf = Date.UTC(2026, 10, 27, 12);

describe("threadDay", () => {
  it("calls the same UTC day today, including its first and last moment", () => {
    expect(threadDay(Date.UTC(2026, 10, 27, 0, 0), asOf)).toBe("today");
    expect(threadDay(Date.UTC(2026, 10, 27, 23, 59), asOf)).toBe("today");
  });

  it("calls the day before yesterday across the UTC midnight", () => {
    expect(threadDay(Date.UTC(2026, 10, 26, 23, 59), asOf)).toBe("yesterday");
    expect(threadDay(Date.UTC(2026, 10, 26, 0, 0), asOf)).toBe("yesterday");
  });

  it("calls anything older earlier", () => {
    expect(threadDay(Date.UTC(2026, 10, 25, 23, 59), asOf)).toBe("earlier");
    expect(threadDay(Date.UTC(2026, 9, 1), asOf)).toBe("earlier");
  });
});
