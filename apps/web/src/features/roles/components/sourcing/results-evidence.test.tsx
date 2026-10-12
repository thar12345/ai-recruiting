import { screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import type {
  SourcingCandidateStatusView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { row, roleId, threadId } from "./results-test-fixtures";
import {
  AlsoInStatus,
  CandidateStatus,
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

function Status({
  runStatus = "completed",
  status,
}: Readonly<{
  runStatus?: string;
  status: SourcingCandidateStatusView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p data-testid="status">
      <CandidateStatus
        fullyScored
        roleId={roleId}
        runStatus={runStatus}
        status={status}
        t={t}
        threadId={threadId}
      />
    </p>
  );
}

describe("CandidateStatus (PRO-357)", () => {
  it.each([
    [
      { kind: "approved", reasonText: null },
      "Approved · in the Ready pool",
    ],
    [
      { kind: "approved", reasonText: "Strong fit" },
      "Approved · Strong fit · in the Ready pool",
    ],
    [{ kind: "rejected", reasonText: "Too senior" }, "Rejected · Too senior"],
    [{ kind: "rejected", reasonText: null }, "Rejected"],
    [{ kind: "undecided_eligible" }, "Undecided · eligible"],
    [{ kind: "eligibility", eligibility: "suppressed" }, "Suppressed"],
    [{ kind: "eligibility", eligibility: "duplicate" }, "Already a candidacy"],
  ] as const)("reads %j as %s", (status, words) => {
    renderWithIntl(<Status status={status} />);
    expect(screen.getByTestId("status")).toHaveTextContent(words);
  });

  it("hands an Also-in row to the Also-in reading", () => {
    renderWithIntl(
      <Status status={{ kind: "also_in", alsoIn: alsoIn("approved") }} />,
    );
    expect(screen.getByTestId("status")).toHaveTextContent(
      "Also in Run 3 · Approved",
    );
  });

  it("reads an eligible row in a run still scoring as scoring", () => {
    renderWithIntl(
      <Status
        runStatus="evaluating"
        status={{ kind: "eligibility", eligibility: "eligible" }}
      />,
    );
    expect(screen.getByTestId("status")).toHaveTextContent(
      "Scored — run incomplete",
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
