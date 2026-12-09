import { describe, expect, it } from "vitest";
import { emptySourcingBrief } from "@provena/contracts";
import {
  readCompensationBudgetText,
  readSourcingCompensationPolicy,
  resolveRoleCompensationPolicy,
  resolveBriefCompensationClarification,
} from "../src/sourcing-compensation-policy.ts";

import budgetTextVectors from "./compensation-budget-text.vectors.json" with { type: "json" };

const version = "11111111-1111-4111-8111-111111111111";

describe("sourcing compensation policy", () => {
  it.each(budgetTextVectors)(
    "reads the vector $text the same way as the database",
    ({ text, budget }) => {
      expect(readCompensationBudgetText(text)).toEqual(
        budget === null ? null : { ...budget, period: "annual" },
      );
    },
  );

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

  it.each([
    [
      {
        currency: "CAD",
        min: null,
        max: 195_000,
        note: "Maximum annual base salary of CAD 195,000",
      },
      { min: null, max: 195_000 },
    ],
    [
      {
        currency: "CAD",
        min: 165_000,
        max: 195_000,
        note: "Annual base salary, CAD 165,000 to 195,000 per year",
      },
      { min: 165_000, max: 195_000 },
    ],
  ])(
    "keeps the numeric bounds of a clarification whose note restates them",
    (answer, bounds) => {
      const item = {
        ...emptySourcingBrief(version).items.compensation,
        status: "answered" as const,
        source: "member" as const,
        answer,
      };
      expect(
        resolveBriefCompensationClarification(version, item)?.budgets,
      ).toEqual([
        { basis: "base", currency: "CAD", period: "annual", ...bounds },
      ]);
    },
  );

  it("leaves a clarification without pay units unresolved", () => {
    const item = {
      ...emptySourcingBrief(version).items.compensation,
      status: "answered" as const,
      source: "member" as const,
      answer: {
        currency: "CAD",
        min: null,
        max: 195_000,
        note: "for this search",
      },
    };
    expect(resolveBriefCompensationClarification(version, item)).toBeNull();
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
