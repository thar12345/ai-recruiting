import { screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import type { SourcingResultsRowView } from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { row, roleId, threadId } from "./results-test-fixtures";
import {
  AlsoInStatus,
  eligibilityText,
  reasonText,
  tenureText,
  tierText,
  trajectoryText,
  type Translate,
} from "./results-evidence";

const alsoIn = (
  decision: NonNullable<SourcingResultsRowView["alsoIn"]>["decision"],
) => ({
  decision,
  runId: "44444444-4444-4444-8444-444444444444",
  runNumber: 3,
  strategyId: threadId,
  threadNumber: 1,
  threadTitle: null,
});

function Probe({ render }: Readonly<{ render: (t: Translate) => string }>) {
  const t = useTranslations("Product.Role.sourcing");
  return <p>{render(t)}</p>;
}

function text(render: (t: Translate) => string) {
  const { container } = renderWithIntl(<Probe render={render} />);
  return container.textContent;
}

function AlsoIn({
  decision,
}: Readonly<{ decision: ReturnType<typeof alsoIn>["decision"] }>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p data-testid="also-in">
      <AlsoInStatus
        alsoIn={alsoIn(decision)}
        roleId={roleId}
        t={t}
        threadId={threadId}
      />
    </p>
  );
}

describe("AlsoInStatus", () => {
  it.each([
    ["pending", "Pending"],
    // PRO-329 (D4): Skip is gone, so a skipped Candidacy reads as undecided.
    ["skipped", "Pending"],
    ["approved", "Approved"],
    ["rejected", "Rejected"],
  ] as const)("reads a %s decision as %s", (decision, word) => {
    renderWithIntl(<AlsoIn decision={decision} />);
    expect(screen.getByTestId("also-in")).toHaveTextContent(
      `Also in Run 3 · ${word}`,
    );
  });
});

describe("evidence text", () => {
  it("names each eligibility in words", () => {
    expect(
      text((t) => eligibilityText(t, "suppressed", "completed", false)),
    ).toBe("Suppressed");
  });

  it("reads an unscored legacy row by why it is unscored", () => {
    const unscored = { ...row, tier: null, rankingReason: null };
    expect(text((t) => tierText(t, unscored, "evaluating"))).toBe("Scoring…");
    expect(text((t) => reasonText(t, unscored, "evaluating"))).toBe(
      "Reason pending.",
    );
  });

  it("reads trajectory and tenure from the saved facts", () => {
    expect(
      text(
        (t) =>
          `${trajectoryText(t, { ...row, trajectory: { label: "steady", promotions: 1, spanMonths: 47 } })}`,
      ),
    ).toContain("Steady");
    expect(text((t) => tenureText(t, row))).toContain("2.9");
  });
});
