import { describe, expect, it } from "vitest";
import { emptySourcingBrief } from "@provena/contracts";
import {
  readCompensationBudgetText,
  readSourcingCompensationPolicy,
  resolveRoleCompensationPolicy,
  resolveBriefCompensationClarification,
} from "../src/sourcing-compensation-policy.ts";

const version = "11111111-1111-4111-8111-111111111111";

describe("sourcing compensation policy", () => {
  it.each([
    ["CAD 200k–250k annual total comp", 200_000, 250_000],
    ["CAD 200–250k annual total compensation", 200_000, 250_000],
    ["CAD 200,000–250,000 total comp per year", 200_000, 250_000],
    ["CAD 200,000–250k total comp per year", 200_000, 250_000],
    ["Up to CAD 250k total comp per year", null, 250_000],
    ["Minimum CAD 200k total comp per year", 200_000, null],
    ["From CAD 200k total comp per year", 200_000, null],
    ["At least CAD 200k total comp per year", 200_000, null],
  ])("reads only explicit pay units from %s", (text, min, max) => {
    expect(readCompensationBudgetText(text)).toEqual({
      basis: "total",
      currency: "CAD",
      period: "annual",
      min,
      max,
    });
  });

  it.each([
    "$200k–250k total comp per year",
    "CAD 200k–250k",
    "CAD 200k–250k total comp",
    "CAD 200k base plus USD 30k bonus per year",
    "OTE 200k–250k annual total comp",
    "CAD 300k–250k annual total comp",
    "CAD 200k base and total per year",
    "USD 200k+ total annually",
    "USD 200,000+ total annually",
    "USD 200k + total annually",
    "USD 200k or more total annually",
    "Starting at USD 200k total annually",
    "Greater than USD 200k total annually",
    "More than USD 200k total annually",
    "> USD 200k total annually",
    "< USD 200k total annually",
    "≥ USD 200k total annually",
    "≤ USD 200k total annually",
  ])("leaves ambiguous wording unresolved for %s", (text) => {
    expect(readCompensationBudgetText(text)).toBeNull();
  });

  it("keeps an explicit base band when a separate bonus is mentioned", () => {
    expect(
      readCompensationBudgetText("CAD 150k–200k base per year + bonus"),
    ).toEqual({
      basis: "base",
      currency: "CAD",
      period: "annual",
      min: 150_000,
      max: 200_000,
    });
  });

  it("does not turn open-ended role pay into a filter", () => {
    expect(
      resolveRoleCompensationPolicy(version, ["USD 200k+ total annually"]),
    ).toEqual({
      source: "unresolved",
      budgets: [],
      roleBrainVersionId: version,
    });
  });

  it("reads OTE as ordinary wording while recognizing the actual currency", () => {
    expect(
      readCompensationBudgetText("OTE CAD 200–250k annual total comp")
        ?.currency,
    ).toBe("CAD");
  });

  it("keeps an unresolved role visible and resolves separate base and total caps", () => {
    expect(resolveRoleCompensationPolicy(version, ["$200k–250k"])).toEqual({
      source: "unresolved",
      budgets: [],
      roleBrainVersionId: version,
    });
    const policy = resolveRoleCompensationPolicy(version, [
      "CAD 190k base per year",
      "CAD 250k annual total comp",
    ]);
    expect(policy.source).toBe("role_brain");
    expect(policy.budgets.map((budget) => budget.basis)).toEqual([
      "base",
      "total",
    ]);
  });

  it("rejects a duplicate pay basis and unavailable source claiming amounts", () => {
    expect(
      resolveRoleCompensationPolicy(version, [
        "CAD 190k base per year",
        "CAD 200k base per year",
      ]).source,
    ).toBe("unresolved");
    expect(
      readSourcingCompensationPolicy({
        source: "disabled",
        budgets: [
          {
            basis: "base",
            currency: "CAD",
            period: "annual",
            min: null,
            max: 190_000,
          },
        ],
        roleBrainVersionId: version,
      }),
    ).toBeNull();
  });

  it("turns a saved member clarification into a role-version default", () => {
    const item = {
      ...emptySourcingBrief(version).items.compensation,
      status: "answered" as const,
      source: "member" as const,
      answer: {
        currency: "CAD",
        min: 200_000,
        max: 250_000,
        note: "annual total compensation",
      },
    };
    expect(resolveBriefCompensationClarification(version, item)).toEqual({
      budgets: [
        {
          basis: "total",
          currency: "CAD",
          period: "annual",
          min: 200_000,
          max: 250_000,
        },
      ],
      source: "role_clarification",
      roleBrainVersionId: version,
    });
    expect(resolveBriefCompensationClarification(null, item)).toBeNull();
    expect(
      resolveBriefCompensationClarification(version, {
        ...item,
        source: "role_brain",
      }),
    ).toBeNull();
    expect(
      resolveBriefCompensationClarification(version, {
        ...item,
        answer: { ...item.answer, note: null },
      }),
    ).toBeNull();
  });
});
