import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { screenSuggestionsView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-test-fixtures";
import type { AutonomousSourcingRoleBrainSuggestionView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleBrainSuggestionCard } from "./autonomous-sourcing-role-brain-suggestion-card";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings;
const suggestions = copy.suggestions;
const review = englishMessages.Product.AutonomousSourcing.role.review;
const [mustHave, pick] = screenSuggestionsView.open as [
  AutonomousSourcingRoleBrainSuggestionView,
  AutonomousSourcingRoleBrainSuggestionView,
];
const [dismissed, outOfDate] = screenSuggestionsView.earlier as [
  AutonomousSourcingRoleBrainSuggestionView,
  AutonomousSourcingRoleBrainSuggestionView,
];

function show(
  suggestion: AutonomousSourcingRoleBrainSuggestionView,
  options: { pending?: boolean; readOnly?: boolean } = {},
) {
  const onResolve = vi.fn();
  renderWithIntl(
    <ul>
      <AutonomousSourcingRoleBrainSuggestionCard
        pending={options.pending ?? false}
        roleId={screenSuggestionsView.roleId}
        suggestion={suggestion}
        {...(options.readOnly === true ? {} : { onResolve })}
      />
    </ul>,
  );
  return onResolve;
}

describe("AutonomousSourcingRoleBrainSuggestionCard", () => {
  it("says what the reviewers approved against a must-have, with the must-have's text and the count", () => {
    show(mustHave);
    expect(
      screen.getByText(
        "Reviewers approved 6 people the judge read as missing the must-have “Five years running payment systems”.",
      ),
    ).toBeVisible();
  });

  it("says what the reviewers rejected, with the quick pick as its label and not its code", () => {
    show(pick);
    expect(
      screen.getByText(
        "Reviewers rejected 5 people who met every must-have, giving “Changes jobs too often” as the reason.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/job_hopper/u)).toBeNull();
  });

  it("counts one person in the singular", () => {
    show({ ...mustHave, currentEvidenceCount: 1, evidenceCount: 1 });
    expect(
      screen.getByText(/Reviewers approved 1 person the judge/u),
    ).toBeVisible();
  });

  it("names itself by its sentence for a screen reader", () => {
    show(mustHave);
    expect(
      screen.getByRole("listitem", {
        name: /Reviewers approved 6 people the judge read as missing/u,
      }),
    ).toBeVisible();
  });

  it("says when it was raised and from which Role Brain version", () => {
    show(mustHave);
    expect(
      screen.getByText("Raised Nov 20, 2026 from Role Brain version 2."),
    ).toBeVisible();
  });

  it("says how many of the cited decisions still stand only when some do not", () => {
    show(mustHave);
    expect(
      screen.getByText("5 of those 6 decisions still stand."),
    ).toBeVisible();
    expect(screen.queryByText(/of those 5 decisions/u)).toBeNull();
  });

  it("does not repeat the count when every cited decision still stands", () => {
    show(pick);
    expect(screen.queryByText(/still stand/u)).toBeNull();
  });

  it("opens the decisions with outcome, reasons, judge verdict and note, and marks a sample and a change of mind in words", () => {
    show(mustHave);
    fireEvent.click(
      screen.getByRole("button", { name: "Based on 6 decisions" }),
    );
    const list = screen.getByRole("list", { name: copy.decisions.listLabel });
    const [first, second] = within(list).getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(within(first).getByText(copy.decisions.approved)).toBeVisible();
    expect(within(first).getByText(review.aiRejected)).toBeVisible();
    expect(within(first).getByText("Reasons: Great fit")).toBeVisible();
    expect(within(first).getByText("The judge said: Judged no")).toBeVisible();
    expect(
      within(first).getByText("Your note: Strong on the product side"),
    ).toBeVisible();
    expect(within(first).queryByText(copy.decisions.superseded)).toBeNull();
    expect(within(second).getByText(copy.decisions.superseded)).toBeVisible();
    expect(within(second).getByText(copy.decisions.noReason)).toBeVisible();
  });

  it("shows a rejection the judge called strong, with both its reasons and no sample mark", () => {
    show(pick);
    fireEvent.click(
      screen.getByRole("button", { name: "Based on 5 decisions" }),
    );
    const list = screen.getByRole("list", { name: copy.decisions.listLabel });
    expect(within(list).getByText(copy.decisions.rejected)).toBeVisible();
    expect(
      within(list).getByText("Reasons: Changes jobs too often and Wrong level"),
    ).toBeVisible();
    expect(
      within(list).getByText("The judge said: Strong match"),
    ).toBeVisible();
    expect(within(list).queryByText(review.aiRejected)).toBeNull();
  });

  it("shows no disclosure for a suggestion that cites no decision the screen carries", () => {
    show(dismissed);
    expect(screen.queryByRole("button", { name: /Based on/u })).toBeNull();
  });

  it("offers the Role Overview, Dismiss and Mark done, each named by what it is about", () => {
    const onResolve = show(mustHave);
    const subject = "Five years running payment systems";
    const link = screen.getByRole("link", {
      name: `Change “${subject}” on the Role Overview`,
    });
    expect(link).toHaveAttribute(
      "href",
      `/roles/${screenSuggestionsView.roleId}`,
    );
    expect(link).toHaveTextContent(suggestions.overview);
    fireEvent.click(
      screen.getByRole("button", {
        name: `Dismiss the suggestion about “${subject}”`,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: `Mark the suggestion about “${subject}” as done`,
      }),
    );
    expect(onResolve.mock.calls).toEqual([["dismissed"], ["done"]]);
  });

  it("names the buttons of a pick suggestion by the pick's label", () => {
    show(pick);
    expect(
      screen.getByRole("button", {
        name: "Dismiss the suggestion about “Changes jobs too often”",
      }),
    ).toBeVisible();
  });

  it("disables Dismiss and Mark done while a request is on its way and leaves the link", () => {
    show(mustHave, { pending: true });
    expect(
      screen.getByRole("button", { name: /Dismiss the suggestion/u }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Mark the suggestion/u }),
    ).toBeDisabled();
    expect(
      screen.getByRole("link", { name: /on the Role Overview/u }),
    ).toBeVisible();
  });

  it("marks an out of date suggestion with a badge and a sentence, and offers no action", () => {
    show({ ...mustHave, outOfDate: true });
    expect(screen.getByText(suggestions.badges.outOfDate)).toBeVisible();
    expect(screen.getByText(suggestions.outOfDate)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Dismiss/u })).toBeNull();
    expect(screen.queryByRole("button", { name: /Mark the/u })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a closed suggestion read-only, with who closed it and when", () => {
    show(dismissed, { readOnly: true });
    expect(screen.getByText(suggestions.badges.dismissed)).toBeVisible();
    expect(
      screen.getByText("Dismissed by Synthetic Member on Nov 11, 2026."),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a suggestion the sweep closed as out of date, naming nobody", () => {
    show(outOfDate, { readOnly: true });
    expect(screen.getByText(suggestions.badges.outOfDate)).toBeVisible();
    expect(
      screen.getByText("Closed as out of date on Nov 6, 2026."),
    ).toBeVisible();
    expect(screen.queryByText(/Dismissed by/u)).toBeNull();
  });

  it("shows a suggestion marked done with its badge", () => {
    show({ ...dismissed, status: "done" }, { readOnly: true });
    expect(screen.getByText(suggestions.badges.done)).toBeVisible();
    expect(
      screen.getByText("Marked done by Synthetic Member on Nov 11, 2026."),
    ).toBeVisible();
  });

  it("offers no action on an open card the parent gave no handler", () => {
    show(mustHave, { readOnly: true });
    expect(screen.queryByRole("button", { name: /Dismiss/u })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
