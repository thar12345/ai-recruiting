// @vitest-environment node

import { describe, expect, it } from "vitest";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";

describe("Crust admission waits", () => {
  it("keeps the first hinted wait and backs off consecutive short hints", () => {
    expect(crustAdmissionWaitSeconds(0, 4_500)).toBe(5);
    expect(crustAdmissionWaitSeconds(0, 2_000)).toBe(2);
    const waits = Array.from({ length: 6 }, (_, wait) =>
      crustAdmissionWaitSeconds(wait, 2_000),
    );
    expect(waits).toEqual([2, 5, 15, 30, 65, 125]);
    expect(waits.slice(0, 5).reduce((total, value) => total + value, 0)).toBe(
      117,
    );
  });

  it("stays bounded for missing, invalid and oversized hints", () => {
    expect(crustAdmissionWaitSeconds(0, null)).toBe(5);
    expect(crustAdmissionWaitSeconds(0, -1)).toBe(5);
    expect(crustAdmissionWaitSeconds(0, 1.5)).toBe(5);
    expect(crustAdmissionWaitSeconds(0, 600_000)).toBe(125);
    expect(crustAdmissionWaitSeconds(40, null)).toBe(125);
    expect(crustAdmissionWaitSeconds(4, null, 65)).toBe(65);
  });
});
