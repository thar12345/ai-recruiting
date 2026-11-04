import { describe, expect, it } from "vitest";

import {
  readRecentTurnComponents,
  recentTurnCardsCompactBounds,
  recentTurnCardsFullBounds,
  recentTurnCardsOmittedMarker,
  recentTurnCardsTruncationMarker,
  renderRecentTurnCards,
  renderRecentTurnsCards,
} from "../src/sourcing-chat-recent-cards.ts";

const companyList = {
  companies: [
    {
      headcount: 120,
      name: "Northwind Synthetic",
      note: "Sells scheduling software to businesses.",
      providerCompanyId: "synthetic-company-1",
    },
    {
      headcount: null,
      name: "Contoso\nSynthetic",
      note: null,
      providerCompanyId: "synthetic-company-2",
    },
  ],
  kind: "company_list",
  title: "Scheduling software",
};
const factList = {
  facts: [{ label: "Funding", value: "Series B" }],
  kind: "fact_list",
  title: null,
};
const text = { kind: "text", paragraphs: ["First.", "Second\nline."] };

function components(...stored: unknown[]) {
  return readRecentTurnComponents(stored);
}

describe("readRecentTurnComponents", () => {
  it("reads valid components and drops the ones the schema refuses", () => {
    const read = components(text, { kind: "company_list" }, 7, null, factList);
    expect(read?.map((component) => component.kind)).toEqual([
      "text",
      "fact_list",
    ]);
  });

  it("reads nothing from a value that is not an array or holds nothing valid", () => {
    expect(readRecentTurnComponents(null)).toBeNull();
    expect(readRecentTurnComponents({ kind: "text" })).toBeNull();
    expect(readRecentTurnComponents([])).toBeNull();
    expect(readRecentTurnComponents([{ kind: "nonsense" }])).toBeNull();
  });
});

describe("renderRecentTurnCards", () => {
  it("renders text, a company list and a fact list as plain lines", () => {
    expect(renderRecentTurnCards(components(text, companyList, factList))).toBe(
      [
        "First.",
        "Second line.",
        "Companies shown, Scheduling software:",
        "- Northwind Synthetic (about 120 employees): Sells scheduling software to businesses.",
        "- Contoso Synthetic",
        "Facts shown:",
        "- Funding: Series B",
      ].join("\n"),
    );
  });

  it("never renders a proposal, a question bundle, suggested actions, run status, candidate cards or a locked notice", () => {
    const rendered = renderRecentTurnCards(
      components(
        {
          kind: "suggested_actions",
          actions: [{ id: "a", label: "Go", message: "Go on" }],
        },
        {
          kind: "question_options",
          questions: [
            {
              allowFreeText: true,
              defaultOptionId: null,
              id: "q",
              options: [
                { id: "a", label: "Yes" },
                { id: "b", label: "No" },
              ],
              prompt: "Which?",
            },
          ],
        },
        { kind: "locked_notice", reason: "crust_era" },
        {
          kind: "run_status",
          runId: "00000000-0000-4000-8000-000000000001",
          steps: [{ code: "done", detailCount: 3 }],
        },
      ),
    );
    expect(rendered).toBeNull();
  });

  it("is null for no components", () => {
    expect(renderRecentTurnCards(null)).toBeNull();
    expect(renderRecentTurnCards(undefined)).toBeNull();
    expect(renderRecentTurnCards([])).toBeNull();
  });

  it("cuts a long turn at a line boundary with a marker, within the per-turn bound", () => {
    const many = {
      companies: Array.from({ length: 12 }, (_, index) => ({
        headcount: index,
        name: `Synthetic Company Number ${String(index)}`,
        note: "n".repeat(200),
        providerCompanyId: `synthetic-company-${String(index)}`,
      })),
      kind: "company_list",
      title: null,
    };
    const rendered = renderRecentTurnCards(components(many))!;
    expect(rendered.length).toBeLessThanOrEqual(
      recentTurnCardsFullBounds.perTurn,
    );
    expect(rendered.endsWith(`\n${recentTurnCardsTruncationMarker}`)).toBe(
      true,
    );
    expect(rendered).toContain("- Synthetic Company Number 0");
    expect(rendered).not.toContain("Synthetic Company Number 11");
    expect(renderRecentTurnCards(components(many))).toBe(rendered);
  });

  it("does not mark a turn that fits", () => {
    expect(renderRecentTurnCards(components(text))).not.toContain(
      recentTurnCardsTruncationMarker,
    );
  });
});

describe("renderRecentTurnsCards", () => {
  const big = components({
    kind: "text",
    paragraphs: Array.from(
      { length: 12 },
      (_, index) => `${String(index)} ${"w".repeat(190)}`,
    ),
  });

  it("returns one entry per turn, null where a turn showed nothing", () => {
    expect(
      renderRecentTurnsCards([
        { components: components(text) },
        {},
        { components: null },
      ]),
    ).toEqual(["First.\nSecond line.", null, null]);
  });

  it("spends the overall bound from the newest turn backwards, so ten turns cannot balloon the input", () => {
    const turns = Array.from({ length: 10 }, () => ({ components: big }));
    const rendered = renderRecentTurnsCards(turns);
    const total = rendered.reduce(
      (sum, entry) => sum + (entry?.length ?? 0),
      0,
    );
    expect(rendered).toHaveLength(10);
    expect(total).toBeLessThanOrEqual(
      recentTurnCardsFullBounds.total +
        10 * recentTurnCardsOmittedMarker.length,
    );
    // The newest turn keeps the most it can; the oldest are omitted by name.
    expect(rendered[9]!.length).toBeGreaterThan(rendered[0]!.length - 1);
    expect(rendered[9]).not.toBe(recentTurnCardsOmittedMarker);
    expect(rendered[0]).toBe(recentTurnCardsOmittedMarker);
    expect(
      rendered.some((entry) =>
        entry?.endsWith(recentTurnCardsTruncationMarker),
      ),
    ).toBe(true);
  });

  it("holds the bounds a prompt before v26 was written for at 1,500 and 6,000", () => {
    expect(recentTurnCardsFullBounds).toEqual({ perTurn: 1_500, total: 6_000 });
    const rendered = renderRecentTurnsCards(
      Array.from({ length: 10 }, () => ({ components: big })),
    );
    const kept = rendered.filter(
      (entry) => entry !== null && entry !== recentTurnCardsOmittedMarker,
    );
    const total = kept.reduce((sum, entry) => sum + (entry?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(6_000);
    expect(total).toBeGreaterThan(3_000);
    const single = renderRecentTurnCards(big)!;
    expect(single.length).toBeLessThanOrEqual(1_500);
    expect(single.length).toBeGreaterThan(1_000);
  });

  it("holds ten turns of cards to 3,000 characters, 1,000 for any one, under the compact bounds", () => {
    expect(recentTurnCardsCompactBounds).toEqual({
      perTurn: 1_000,
      total: 3_000,
    });
    const rendered = renderRecentTurnsCards(
      Array.from({ length: 10 }, () => ({ components: big })),
      recentTurnCardsCompactBounds,
    );
    const kept = rendered.filter(
      (entry) => entry !== null && entry !== recentTurnCardsOmittedMarker,
    );
    expect(
      kept.reduce((sum, entry) => sum + (entry?.length ?? 0), 0),
    ).toBeLessThanOrEqual(3_000);
    for (const entry of rendered) {
      expect(entry?.length ?? 0).toBeLessThanOrEqual(1_000);
    }
  });

  it("is deterministic", () => {
    const turns = Array.from({ length: 6 }, () => ({ components: big }));
    expect(renderRecentTurnsCards(turns)).toEqual(
      renderRecentTurnsCards(turns),
    );
  });
});
