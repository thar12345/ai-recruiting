import { describe, expect, it } from "vitest";

import {
  autonomousSourcingMetricsHref,
  defaultAutonomousSourcingMetricsChoice,
  parseAutonomousSourcingMetricsChoice,
} from "./autonomous-sourcing-metrics-query";

describe("parseAutonomousSourcingMetricsChoice", () => {
  it("defaults to the last 90 days and no split", () => {
    expect(parseAutonomousSourcingMetricsChoice({})).toEqual({
      split: "none",
      window: 90,
    });
    expect(defaultAutonomousSourcingMetricsChoice).toEqual({
      split: "none",
      window: 90,
    });
  });

  it.each([
    ["30", 30],
    ["90", 90],
    ["365", 365],
    ["all", "all"],
  ] as const)("reads the window %s", (given, window) => {
    expect(parseAutonomousSourcingMetricsChoice({ window: given }).window).toBe(
      window,
    );
  });

  it.each(["none", "judge_prompt", "policy"] as const)(
    "reads the split %s",
    (split) => {
      expect(parseAutonomousSourcingMetricsChoice({ split }).split).toBe(split);
    },
  );

  it("falls back to the default of one parameter without touching the other", () => {
    expect(
      parseAutonomousSourcingMetricsChoice({ split: "policy", window: "7" }),
    ).toEqual({ split: "policy", window: 90 });
    expect(
      parseAutonomousSourcingMetricsChoice({ split: "company", window: "30" }),
    ).toEqual({ split: "none", window: 30 });
  });

  it.each([
    ["an empty window", { window: "" }],
    ["a repeated window", { window: ["30", "90"] }],
    ["an upper case window", { window: "ALL" }],
    ["a fractional window", { window: "30.5" }],
    ["a negative window", { window: "-30" }],
    ["a window with a space", { window: " 30" }],
    ["an undefined window", { window: undefined }],
  ])("refuses %s and reads the default", (_label, parameters) => {
    expect(parseAutonomousSourcingMetricsChoice(parameters).window).toBe(90);
  });

  it("refuses a repeated or unknown split and reads the default", () => {
    expect(
      parseAutonomousSourcingMetricsChoice({ split: ["policy", "none"] }).split,
    ).toBe("none");
    expect(parseAutonomousSourcingMetricsChoice({ split: "" }).split).toBe(
      "none",
    );
    expect(
      parseAutonomousSourcingMetricsChoice({ split: "POLICY" }).split,
    ).toBe("none");
  });
});

describe("autonomousSourcingMetricsHref", () => {
  it("writes the choice into the address, split first", () => {
    expect(
      autonomousSourcingMetricsHref("/beta/autonomous-sourcing/metrics", {
        split: "judge_prompt",
        window: 365,
      }),
    ).toBe("/beta/autonomous-sourcing/metrics?split=judge_prompt&window=365");
    expect(
      autonomousSourcingMetricsHref("/x", { split: "none", window: "all" }),
    ).toBe("/x?split=none&window=all");
  });

  it("round trips through the parser", () => {
    for (const window of [30, 90, 365, "all"] as const) {
      for (const split of ["none", "judge_prompt", "policy"] as const) {
        const query = autonomousSourcingMetricsHref("/x", {
          split,
          window,
        }).split("?")[1]!;
        const parameters = Object.fromEntries(new URLSearchParams(query));
        expect(parseAutonomousSourcingMetricsChoice(parameters)).toEqual({
          split,
          window,
        });
      }
    }
  });
});
