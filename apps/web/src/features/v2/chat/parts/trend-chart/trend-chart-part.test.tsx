import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  trendChartSample,
  trendChartWeeklySample,
} from "@/features/v2/sample-data/chat/trend-chart";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import type { TrendChartData } from "./schema";
import { TrendChartPart } from "./trend-chart-part";

const copy = englishMessages.V2.Chat.parts.trendChart;

function renderChart(data: TrendChartData) {
  const { actions, calls } = recordingV2ChatPartActions();
  const view = renderWithIntl(<TrendChartPart data={data} actions={actions} />);

  return { ...view, calls };
}

function markers(container: HTMLElement) {
  return container.querySelectorAll('[data-slot="trend-marker"]');
}

describe("TrendChartPart", () => {
  it("draws two lines with a legend and a marker for every figure", () => {
    const { container } = renderChart(trendChartWeeklySample);

    expect(
      screen.getByRole("heading", { name: trendChartWeeklySample.title }),
    ).toBeInTheDocument();
    const legend = screen.getByRole("list", { name: copy.legend });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(2);
    expect(within(legend).getByText("Reply rate")).toBeInTheDocument();
    expect(container.querySelectorAll("path")).toHaveLength(2);
    expect(markers(container)).toHaveLength(15);
  });

  it("marks the series by shape as well as colour", () => {
    const { container } = renderChart(trendChartWeeklySample);
    const shapes = [...markers(container)].map((marker) =>
      marker.classList.contains("rounded-full") ? "circle" : "square",
    );

    expect(shapes.filter((shape) => shape === "circle")).toHaveLength(8);
    expect(shapes.filter((shape) => shape === "square")).toHaveLength(7);
  });

  it("reads a missing figure as too few to show and explains the gap", () => {
    renderChart(trendChartWeeklySample);

    const firstRow = screen.getAllByRole("row")[1];
    expect(firstRow).toBeDefined();
    expect(
      within(firstRow as HTMLElement).getByText(copy.tooFew),
    ).toBeInTheDocument();
    expect(screen.getAllByText(copy.tooFew)).toHaveLength(1);
    expect(
      screen.getByText(copy.gapNote.replace("{minimum, number}", "10")),
    ).toBeInTheDocument();
  });

  it("breaks the line at a gap in the middle", () => {
    const { container } = renderChart({
      chart: "line",
      title: "Approval rate",
      unit: "percent",
      labels: ["One", "Two", "Three", "Four"],
      series: [{ label: "Approval", values: [0.3, null, 0.4, 0.5] }],
    });

    expect(
      container.querySelector("path")?.getAttribute("d")?.match(/M/gu),
    ).toHaveLength(2);
    expect(markers(container)).toHaveLength(3);
  });

  it("shows no legend for one series and no gap note without a gap", () => {
    renderChart({
      chart: "line",
      title: "Approval rate",
      unit: "percent",
      labels: ["One", "Two"],
      series: [{ label: "Approval", values: [0.4, 0.5] }],
    });

    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/too few to show a rate/u),
    ).not.toBeInTheDocument();
  });

  it("draws one bar per figure and no line", () => {
    const { container } = renderChart(trendChartSample);

    expect(container.querySelectorAll('[data-slot="trend-bar"]')).toHaveLength(
      3,
    );
    expect(container.querySelector("path")).toBeNull();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("draws no bar for a missing figure", () => {
    const { container } = renderChart({
      chart: "bar",
      title: "Approval rate by cycle",
      unit: "percent",
      labels: ["Cycle 1", "Cycle 2"],
      series: [{ label: "Approval", values: [null, 0.5] }],
    });

    expect(container.querySelectorAll('[data-slot="trend-bar"]')).toHaveLength(
      1,
    );
  });

  it("formats a percent as a whole number and a count as a number", () => {
    renderChart(trendChartSample);
    expect(screen.getByText("38%", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText("48%", { selector: "td" })).toBeInTheDocument();
  });

  it("formats a count with grouping and a whole-number axis", () => {
    renderChart({
      chart: "bar",
      title: "Approved",
      unit: "count",
      labels: ["One", "Two"],
      series: [{ label: "Approved", values: [1_200, 3] }],
    });

    expect(screen.getByText("1,200", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText("3", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText("1,200", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("%", { exact: false })).not.toBeInTheDocument();
  });

  it("keeps the table in the page and reveals it with Show values", () => {
    const { container } = renderChart(trendChartWeeklySample);
    const toggle = screen.getByRole("button", { name: copy.showValues });
    const region = container.querySelector("[data-state]");

    expect(
      screen.getByRole("table", { name: trendChartWeeklySample.title }),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(region).toHaveAttribute("data-state", "hidden");

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAccessibleName(copy.showValues);
    expect(region).toHaveAttribute("data-state", "shown");
    expect(region).toHaveAttribute("tabindex", "0");
    expect(screen.getAllByRole("row")).toHaveLength(9);
  });

  it("calls no action", () => {
    const { calls } = renderChart(trendChartWeeklySample);

    fireEvent.click(screen.getByRole("button", { name: copy.showValues }));

    expect(calls).toEqual({
      sendPrompt: [],
      openConfirmation: [],
      confirm: [],
      cancel: [],
      linkTo: [],
      showToast: [],
    });
  });

  it("is labelled by its title", () => {
    renderChart(trendChartSample);

    expect(
      screen.getByRole("figure", { name: trendChartSample.title }),
    ).toBeInTheDocument();
  });
});
