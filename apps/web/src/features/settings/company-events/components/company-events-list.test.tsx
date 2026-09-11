import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Card } from "@/components/ui/card";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyEventsList } from "./company-events-list";

const layoff = Object.freeze({
  affectedCount: 1200,
  affectedPercentBp: 1500,
  attribution: "Layoffs.fyi",
  attributionUrl: "https://layoffs.fyi/",
  companyDomain: null,
  companyName: "Synthetic Layoff Co",
  eventDate: "2026-08-01",
  id: "00000000-0000-4000-8000-000000000003",
  kind: "layoff" as const,
  location: "New York City",
  source: "layoffs_fyi" as const,
  sourceUrl: "https://example.test/news",
});
const member = Object.freeze({
  ...layoff,
  affectedCount: null,
  affectedPercentBp: null,
  attribution: "Member CSV import",
  attributionUrl: null,
  companyName: "Synthetic RTO Co",
  id: "00000000-0000-4000-8000-000000000004",
  kind: "rto" as const,
  location: null,
  source: "member_csv" as const,
  sourceUrl: "javascript:alert(1)",
});

describe("company events list", () => {
  it("shows every event with its attribution and safe links only", () => {
    renderWithIntl(
      <Card>
        <CompanyEventsList
          view={{ events: [layoff, member], status: "ready", totalCount: 9 }}
        />
      </Card>,
    );
    expect(
      screen.getByText("The latest 2 of 9 recorded events."),
    ).toBeVisible();
    expect(screen.getByText("Synthetic Layoff Co")).toBeVisible();
    expect(screen.getByText("1,200 affected")).toBeVisible();
    expect(screen.getByText("15% of staff")).toBeVisible();
    expect(screen.getAllByText("Event date Aug 1, 2026")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "Source: Layoffs.fyi" }),
    ).toHaveAttribute("href", "https://layoffs.fyi/");
    expect(screen.getAllByRole("link", { name: "Source report" })).toHaveLength(
      1,
    );
    expect(screen.getByText("Source: Member CSV import")).toBeVisible();
    expect(screen.getByText("Return to office")).toBeVisible();
  });

  it("renders the empty and unavailable states", () => {
    const { unmount } = renderWithIntl(
      <Card>
        <CompanyEventsList
          view={{ events: [], status: "ready", totalCount: 0 }}
        />
      </Card>,
    );
    expect(
      screen.getByText("No company events have been recorded yet."),
    ).toBeVisible();
    unmount();
    renderWithIntl(
      <Card>
        <CompanyEventsList view={{ status: "unavailable" }} />
      </Card>,
    );
    expect(
      screen.getByText(
        "Company events are temporarily unavailable. Try again.",
      ),
    ).toBeVisible();
  });
});
