import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CandidateCompensation } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";
import { CandidateCompensationCard } from "./candidate-compensation";

const component = {
  status: "estimated",
  confidence: 4,
  confidenceReason: "role_and_market_clear",
  range: { min: 100_000, max: 120_000 },
} as const;
const estimate: CandidateCompensation = {
  schemaVersion: 1,
  currency: "CAD",
  currentRole: { employer: "Example Software", title: "Software Engineer" },
  base: component,
  bonus: { ...component, range: { min: 0, max: 0 } },
  equity: { ...component, range: { min: 20_000, max: 40_000 } },
  total: { ...component, range: { min: 120_000, max: 160_000 } },
};

describe("CandidateCompensationCard", () => {
  it("groups compensation inside each candidate without creating repeated page landmarks", () => {
    renderWithIntl(
      <>
        {Array.from({ length: 8 }, (_, index) => (
          <article aria-label={`Synthetic candidate ${index + 1}`} key={index}>
            <CandidateCompensationCard value={null} />
          </article>
        ))}
      </>,
    );
    const groups = screen.getAllByRole("group", {
      name: "Estimated current compensation",
    });
    expect(groups).toHaveLength(8);
    expect(
      screen.queryAllByRole("region", {
        name: "Estimated current compensation",
      }),
    ).toHaveLength(0);
    for (const group of groups) {
      expect(
        within(group).getByRole("heading", {
          level: 3,
          name: "Estimated current compensation",
        }),
      ).toBeVisible();
      expect(group.closest("article")).not.toBeNull();
    }
  });

  it("shows the estimated current job and per-component confidence", () => {
    renderWithIntl(
      <CandidateCompensationCard
        value={{
          status: "estimated",
          estimate,
          estimatedAt: "2026-11-30T00:00:00Z",
        }}
      />,
    );
    expect(
      screen.getByText("Software Engineer at Example Software"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Confidence 4\/5/u)).toHaveLength(4);
    expect(
      screen.getByText("CAD 120,000–CAD 160,000 per year"),
    ).toBeInTheDocument();
    expect(screen.getByText("CAD 0–CAD 0 per year")).toBeInTheDocument();
  });

  it("keeps pending and unavailable estimates honest", () => {
    const { rerender } = renderWithIntl(
      <CandidateCompensationCard
        value={{ status: "pending", estimate: null, estimatedAt: null }}
      />,
    );
    expect(
      screen.getByText("Compensation estimate is being prepared."),
    ).toBeInTheDocument();
    rerender(<CandidateCompensationCard value={null} />);
    expect(
      screen.getByText(
        "There is not enough information for a compensation estimate.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Confidence/u)).not.toBeInTheDocument();
  });

  it("shows unknown equity and total without zeroing either component", () => {
    const unavailable = {
      status: "unavailable",
      reason: "component_unknown",
    } as const;
    renderWithIntl(
      <CandidateCompensationCard
        value={{
          status: "estimated",
          estimate: { ...estimate, equity: unavailable, total: unavailable },
          estimatedAt: null,
        }}
      />,
    );
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
    expect(screen.getAllByText(/Confidence 4\/5/u)).toHaveLength(2);
  });

  it("compares below-band pay using the configured total basis", () => {
    renderWithIntl(
      <CandidateCompensationCard
        value={{ status: "estimated", estimate, estimatedAt: null }}
        budget={{
          source: "role_brain",
          budgets: [
            {
              currency: "CAD",
              basis: "total",
              period: "annual",
              min: 200_000,
              max: 250_000,
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByText("Total compensation: below this search’s band."),
    ).toBeInTheDocument();
  });
});
