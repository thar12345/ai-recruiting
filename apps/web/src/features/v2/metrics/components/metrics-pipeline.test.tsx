import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { availabilityOf, scopeRoles, summarise } from "../metrics-figures";
import { MetricsPipeline } from "./metrics-pipeline";

const { pipeline, unavailable } = englishMessages.V2.Metrics;

function renderPipeline(
  state: Parameters<typeof availabilityOf>[0] = "default",
) {
  const summary = summarise(
    scopeRoles({ companyId: null, roleId: null }),
    "90",
  );

  return renderWithIntl(
    <MetricsPipeline
      availability={availabilityOf(state)}
      scopeLabel="All companies"
      totals={summary}
      windowLabel="Last 90 days"
    />,
  );
}

function row(name: string): HTMLElement {
  const item = screen.getByText(name, { selector: "span" }).closest("li");
  if (item === null) throw new Error(`No row for ${name}`);

  return item;
}

describe("MetricsPipeline", () => {
  it("lists eleven steps and names the scope and window", () => {
    renderPipeline();

    expect(screen.getAllByRole("listitem")).toHaveLength(11);
    expect(screen.getByText("All companies · Last 90 days")).toBeVisible();
  });

  it("gives a share of the step before, and says Too few for a rate under 10", () => {
    renderPipeline();

    expect(row(pipeline.steps.shown)).toHaveTextContent("of found");
    expect(row(pipeline.steps.shown)).toHaveTextContent("%");
    expect(row(pipeline.steps.clientApproved)).toHaveTextContent(
      pipeline.tooFew,
    );
    expect(row(pipeline.steps.clientApproved)).not.toHaveTextContent("%");
  });

  it("reads the outcome steps as Unavailable and keeps the review steps", () => {
    renderPipeline("outcome-unavailable");

    expect(
      within(row(pipeline.steps.approved)).queryByText(unavailable.value),
    ).toBeNull();
    for (const step of ["contacted", "replied", "hired"] as const) {
      expect(row(pipeline.steps[step])).toHaveTextContent(unavailable.value);
    }
  });
});
