import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  sourcingSearchProposalFixture,
  sourcingSearchProposalLegacyFixture,
  sourcingSearchProposalRevisedFixture,
} from "@/features/chat/chat-fixtures";
import { searchPromptChanges } from "@/features/chat/search-prompt-changes";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingSearchProposalSummary } from "./sourcing-search-proposal-summary";

type Data = Parameters<
  typeof toolResultViews.sourcing_search_proposal.toModel
>[0];

function draw(
  data: Data,
  props: Partial<Parameters<typeof SourcingSearchProposalSummary>[0]> = {},
) {
  renderWithIntl(
    <SourcingSearchProposalSummary
      model={toolResultViews.sourcing_search_proposal.toModel(data)}
      {...props}
    />,
  );
}

const prompt = sourcingSearchProposalFixture.prompt;
const promptParagraph = () =>
  screen.getByText(/Senior platform engineers/u).closest("p")!;
/** The marked pieces of the prompt, by the underline style that carries each. */
const solid = () =>
  [
    ...promptParagraph().querySelectorAll(
      "span.underline:not(.decoration-dashed)",
    ),
  ].map((element) => element.textContent);
const dashed = () =>
  [
    ...promptParagraph().querySelectorAll("span.underline.decoration-dashed"),
  ].map((element) => element.textContent);

describe("SourcingSearchProposalSummary", () => {
  it("names the Role and Company, how many people it looks for and the cap", () => {
    draw(sourcingSearchProposalFixture);

    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText(/at Northwind Synthetic/u)).toBeVisible();
    expect(screen.getByText("Looks for about 50 people")).toBeVisible();
    expect(screen.getByText("Spend cap $2.50")).toBeVisible();
  });

  it("shows the whole prompt, solid under what the AI inferred and dashed under what the Role Brain said", () => {
    draw(sourcingSearchProposalFixture);

    const paragraph = screen
      .getByText(/Senior platform engineers/u)
      .closest("p")!;
    // Each piece's own text node, leaving out the words said only to a screen reader.
    expect(
      [...paragraph.children]
        .flatMap((piece) =>
          [...piece.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent),
        )
        .join(""),
    ).toBe(prompt.promptText);
    expect(solid()).toEqual([
      expect.stringContaining(
        "at high-growth startups that have raised $100M or more",
      ),
      expect.stringContaining(
        "with at least one role owning a production service",
      ),
    ]);
    expect(dashed()).toEqual([
      expect.stringContaining("based in the US and open to remote work"),
      expect.stringContaining("who have led a platform migration"),
    ]);
    // The Member's own words carry no underline.
    expect(solid().join(" ")).not.toContain("Senior platform engineers");
  });

  it("announces each marked range in words, where it starts and where it ends", () => {
    draw(sourcingSearchProposalFixture);

    const spoken = promptParagraph().textContent;
    expect(spoken).toContain(
      "(from the Role Brain: based in the US and open to remote work)",
    );
    expect(spoken).toContain(
      "(from the Role Brain: who have led a platform migration)",
    );
    expect(spoken).toContain(
      "(inferred by the AI: at high-growth startups that have raised $100M or more)",
    );
    expect(spoken).toContain(
      "(inferred by the AI: with at least one role owning a production service)",
    );
    for (const marker of screen.getAllByText(/\(inferred by the AI:/u)) {
      expect(marker).toHaveClass("sr-only");
    }
  });

  it("announces a range that other marks split into pieces once, not at every piece", () => {
    const text = "Engineers at Stripe or Plaid in Canada.";
    const at = (part: string) => ({
      end: text.indexOf(part) + part.length,
      start: text.indexOf(part),
    });
    draw(
      {
        ...sourcingSearchProposalFixture,
        prompt: {
          additions: [{ ...at("at Stripe or Plaid"), source: "inferred" }],
          promptText: text,
        },
      },
      { changes: [at("or Plaid in Canada")] },
    );

    const paragraph = screen.getByText(/^Engineers/u).closest("p")!;
    expect(paragraph.textContent).toBe(
      "Engineers  (inferred by the AI: at Stripe  (changed in this version: or Plaid) in Canada).",
    );
    expect(screen.getAllByText(/\(inferred by the AI:/u)).toHaveLength(1);
    expect(screen.getAllByText(/\(changed in this version:/u)).toHaveLength(1);
  });

  it("explains the marks with a legend that names only the marks it draws", () => {
    draw(sourcingSearchProposalFixture);

    const legend = screen.getByRole("list", {
      name: "How this prompt is marked",
    });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(2);
    expect(legend).toHaveTextContent("Solid underline: inferred by the AI");
    expect(legend).toHaveTextContent("Dashed underline: from the Role Brain");
    expect(legend).not.toHaveTextContent("changed in this version");
  });

  it("draws no legend for a prompt that is all the Member's words", () => {
    draw({
      ...sourcingSearchProposalFixture,
      prompt: { additions: [], promptText: "Senior engineers in Canada." },
    });

    expect(screen.getByText("Senior engineers in Canada.")).toBeVisible();
    expect(
      screen.queryByRole("list", { name: "How this prompt is marked" }),
    ).toBeNull();
  });

  it("highlights what changed since the previous proposal, says so in words and adds it to the legend", () => {
    const changes = searchPromptChanges(
      prompt.promptText,
      sourcingSearchProposalRevisedFixture.prompt.promptText,
    );
    draw(sourcingSearchProposalRevisedFixture, { changes });

    expect(screen.getAllByText(/\(changed in this version:/u)).toHaveLength(
      changes.length,
    );
    const highlighted = [...document.querySelectorAll("span.bg-accent")].map(
      (element) => element.textContent,
    );
    expect(highlighted.join(" ")).toContain("ideally");
    expect(highlighted.join(" ")).toContain("Initech Synthetic");
    expect(
      screen.getByRole("list", { name: "How this prompt is marked" }),
    ).toHaveTextContent("Highlighted: changed in this version");
  });

  it("draws a replaced proposal quietly: muted, no legend, no time left", () => {
    draw(sourcingSearchProposalFixture, {
      changes: [{ end: 5, start: 0 }],
      expires: <span>Expires in 10:00</span>,
      replaced: true,
    });

    expect(
      screen.getByText(/Senior platform engineers/u).closest("p"),
    ).toHaveClass("text-muted-foreground");
    expect(
      screen.queryByRole("list", { name: "How this prompt is marked" }),
    ).toBeNull();
    expect(screen.queryByText(/\(changed in this version:/u)).toBeNull();
  });

  it("draws the time left beside the facts when it is given", () => {
    draw(sourcingSearchProposalFixture, {
      expires: <time>Expires in 30:00</time>,
    });

    expect(screen.getByText("Expires in 30:00")).toBeVisible();
  });

  it("never draws search lines, requirement rows or a count of searches", () => {
    draw(sourcingSearchProposalFixture);

    expect(screen.queryByText(/web search/u)).toBeNull();
    expect(screen.queryByText(/results\)/u)).toBeNull();
    expect(screen.queryByText("Search requirements")).toBeNull();
  });

  it("says one person, not one people", () => {
    draw({ ...sourcingSearchProposalFixture, requestedMatchCount: 1 });

    expect(screen.getByText("Looks for about 1 person")).toBeVisible();
  });

  it("draws a proposal stored before prompts with the Role and the facts, and no search lines", () => {
    draw(sourcingSearchProposalLegacyFixture);

    expect(screen.getByRole("link", { name: "Staff Engineer" })).toBeVisible();
    expect(screen.getByText("Spend cap $2.50")).toBeVisible();
    expect(
      screen.queryByText(/senior platform engineers who work/u),
    ).toBeNull();
    expect(screen.queryByText(/web search/u)).toBeNull();
  });
});
