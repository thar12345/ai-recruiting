import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AutonomousSourcingCostView } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingSpendAmount } from "./autonomous-sourcing-spend-amount";

function show(cost: AutonomousSourcingCostView) {
  return renderWithIntl(<AutonomousSourcingSpendAmount cost={cost} />);
}

describe("AutonomousSourcingSpendAmount", () => {
  it("shows nothing spent as a dollar amount of zero", () => {
    show({ kind: "none" });
    expect(screen.getByText("$0.00")).toBeInTheDocument();
    expect(screen.queryByText(/counted/iu)).not.toBeInTheDocument();
  });

  it("shows an exact amount to the cent, and to the micro-dollar when it has one", () => {
    show({ amountUsd: 1.25, kind: "exact" });
    expect(screen.getByText("$1.25")).toBeInTheDocument();
  });

  it("does not round a small exact amount away", () => {
    show({ amountUsd: 0.007, kind: "exact" });
    expect(screen.getByText("$0.007")).toBeInTheDocument();
    expect(screen.queryByText(/counted/iu)).not.toBeInTheDocument();
  });

  it("shows a known amount beside the number of unknown costs and the amount the cap counted", () => {
    show({
      countedUsd: 0.4,
      kind: "partly_unknown",
      knownUsd: 0.15,
      unknownCount: 2,
    });
    expect(
      screen.getByText("$0.15 known + 2 unknown costs"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Counted as $0.40 against the cap"),
    ).toBeInTheDocument();
  });

  it("says one unknown cost in the singular", () => {
    show({
      countedUsd: 0.4,
      kind: "partly_unknown",
      knownUsd: 0.15,
      unknownCount: 1,
    });
    expect(
      screen.getByText("$0.15 known + 1 unknown cost"),
    ).toBeInTheDocument();
  });

  it("shows only unknown costs as unknown, never as zero, with the amount the cap counted", () => {
    show({ countedUsd: 0.25, kind: "unknown", unknownCount: 3 });
    expect(screen.getByText("Unknown (3 costs)")).toBeInTheDocument();
    expect(
      screen.getByText("Counted as $0.25 against the cap"),
    ).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("names a counted amount of nothing when the cap counted nothing for an unknown cost", () => {
    show({ countedUsd: 0, kind: "unknown", unknownCount: 1 });
    expect(screen.getByText("Unknown (1 cost)")).toBeInTheDocument();
    expect(
      screen.getByText("Counted as $0.00 against the cap"),
    ).toBeInTheDocument();
  });
});
