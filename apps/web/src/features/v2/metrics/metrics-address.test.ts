import { describe, expect, it } from "vitest";

import {
  metricsAddress,
  parseMetricsFocus,
  parseMetricsState,
} from "./metrics-address";

describe("the Metrics address", () => {
  it("reads only the two preview states", () => {
    expect(parseMetricsState("outcome-unavailable")).toBe(
      "outcome-unavailable",
    );
    expect(parseMetricsState("review-unavailable")).toBe("review-unavailable");
    expect(parseMetricsState("loading")).toBe("default");
    expect(parseMetricsState(undefined)).toBe("default");
  });

  it("gives a role its company and drops a role from another company", () => {
    expect(parseMetricsFocus(undefined, "pe")).toEqual({
      companyId: "string",
      roleId: "pe",
    });
    expect(parseMetricsFocus("lumen", "pe")).toEqual({
      companyId: "lumen",
      roleId: null,
    });
    expect(parseMetricsFocus("nowhere", "nothing")).toEqual({
      companyId: null,
      roleId: null,
    });
  });

  it("writes the focus and keeps the preview state", () => {
    expect(metricsAddress({ companyId: null, roleId: null }, "default")).toBe(
      "/v2/metrics",
    );
    expect(
      metricsAddress(
        { companyId: "string", roleId: "pe" },
        "outcome-unavailable",
      ),
    ).toBe("/v2/metrics?company=string&role=pe&state=outcome-unavailable");
    expect(
      metricsAddress({ companyId: null, roleId: null }, "review-unavailable"),
    ).toBe("/v2/metrics?state=review-unavailable");
  });
});
