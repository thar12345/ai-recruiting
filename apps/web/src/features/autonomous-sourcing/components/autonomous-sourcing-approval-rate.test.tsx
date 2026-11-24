import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AutonomousSourcingRateView } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingApprovalRate } from "./autonomous-sourcing-approval-rate";

const rate: AutonomousSourcingRateView = {
  approved: 3,
  decided: 12,
  fraction: 0.25,
  kind: "rate",
  shown: 14,
};
const tooFew: AutonomousSourcingRateView = {
  decided: 9,
  kind: "too_few",
  needed: 10,
  shown: 14,
};

describe("AutonomousSourcingApprovalRate", () => {
  it("shows approved of decided with the percentage, and decided of shown", () => {
    renderWithIntl(<AutonomousSourcingApprovalRate rate={rate} />);

    expect(screen.getByText("3 of 12 approved (25%)")).toBeVisible();
    expect(screen.getByText("12 of 14 decided")).toBeVisible();
  });

  it("shows no percentage below ten decisions, only the count and the number needed", () => {
    renderWithIntl(<AutonomousSourcingApprovalRate rate={tooFew} />);

    expect(
      screen.getByText(
        "Too few decisions to show a rate: 9 decided, 10 needed.",
      ),
    ).toBeVisible();
    expect(screen.getByText("9 of 14 decided")).toBeVisible();
    expect(screen.queryByText(/%/u)).toBeNull();
    expect(screen.queryByText(/approved/u)).toBeNull();
  });

  it("leads a figure with its percentage and then its counts", () => {
    renderWithIntl(
      <AutonomousSourcingApprovalRate rate={rate} variant="stat" />,
    );

    expect(screen.getByText("25%")).toBeVisible();
    expect(screen.getByText("3 of 12 approved")).toBeVisible();
    expect(screen.getByText("12 of 14 decided")).toBeVisible();
  });

  it("leads a figure that has too few decisions with the words, and never a percentage", () => {
    renderWithIntl(
      <AutonomousSourcingApprovalRate rate={tooFew} variant="stat" />,
    );

    expect(screen.getByText("Too few decisions")).toBeVisible();
    expect(screen.getByText("9 decided, 10 needed.")).toBeVisible();
    expect(screen.queryByText(/to show a rate/u)).toBeNull();
    expect(screen.getByText("9 of 14 decided")).toBeVisible();
    expect(screen.queryByText(/%/u)).toBeNull();
  });

  it("formats large counts with separators", () => {
    renderWithIntl(
      <AutonomousSourcingApprovalRate
        rate={{
          approved: 1_200,
          decided: 2_400,
          fraction: 0.5,
          kind: "rate",
          shown: 3_000,
        }}
      />,
    );

    expect(screen.getByText("1,200 of 2,400 approved (50%)")).toBeVisible();
    expect(screen.getByText("2,400 of 3,000 decided")).toBeVisible();
  });

  it("shows nothing decided of nothing shown as too few", () => {
    renderWithIntl(
      <AutonomousSourcingApprovalRate
        rate={{ decided: 0, kind: "too_few", needed: 10, shown: 0 }}
      />,
    );

    expect(screen.getByText("0 of 0 decided")).toBeVisible();
    expect(
      screen.getByText(
        "Too few decisions to show a rate: 0 decided, 10 needed.",
      ),
    ).toBeVisible();
  });
});
