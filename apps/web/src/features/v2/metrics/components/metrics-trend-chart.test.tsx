import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { MetricsTrendChart, type TrendSeries } from "./metrics-trend-chart";

const { trend, unavailable } = englishMessages.V2.Metrics;
const labels = ["3 Nov", "10 Nov", "17 Nov", "24 Nov"] as const;

const approval: TrendSeries = {
  key: "approval",
  label: "Approval rate",
  tone: "one",
  shape: "circle",
  unavailable: false,
  values: [44, 50, 52, 60],
};
const reply: TrendSeries = {
  key: "reply",
  label: "Reply rate",
  tone: "two",
  shape: "square",
  unavailable: false,
  values: [null, 30, null, 28],
};

function renderChart(
  series: readonly TrendSeries[],
  overrides: { unavailable?: boolean } = {},
) {
  return renderWithIntl(
    <MetricsTrendChart
      title="Approval and reply rate"
      subtitle="Each week."
      kind="line"
      labels={labels}
      max={100}
      firstHeader={trend.weekOf}
      unavailable={overrides.unavailable ?? false}
      axisLabel={(value) => `${value}%`}
      series={series}
      describe={(seriesIndex, pointIndex) =>
        `${series[seriesIndex]?.values[pointIndex] ?? 0}%`
      }
    />,
  );
}

function periodButtons() {
  return within(
    screen.getByRole("group", { name: "Approval and reply rate" }),
  ).getAllByRole("button");
}

describe("MetricsTrendChart", () => {
  it("shows a legend for two series and none for one", () => {
    const { unmount } = renderChart([approval, reply]);
    expect(
      screen.getByText("Approval rate", { selector: "li span" }),
    ).toBeVisible();
    expect(
      screen.getByText("Reply rate", { selector: "li span" }),
    ).toBeVisible();
    unmount();

    renderChart([approval]);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("writes each period's values, and says when one is too few to show", () => {
    renderChart([approval, reply]);
    const [first] = periodButtons();

    expect(first).toHaveAccessibleName(
      "3 Nov: Approval rate 44%, Reply rate too few to show",
    );
  });

  it("is one tab stop that the arrow keys, Home and End move along", () => {
    renderChart([approval, reply]);
    const buttons = periodButtons();

    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1, -1]);
    buttons[0]?.focus();
    fireEvent.keyDown(buttons[0] as HTMLElement, { key: "ArrowRight" });
    expect(buttons[1]).toHaveFocus();
    fireEvent.keyDown(buttons[1] as HTMLElement, { key: "End" });
    expect(buttons[3]).toHaveFocus();
    fireEvent.keyDown(buttons[3] as HTMLElement, { key: "ArrowRight" });
    expect(buttons[3]).toHaveFocus();
    fireEvent.keyDown(buttons[3] as HTMLElement, { key: "ArrowLeft" });
    expect(buttons[2]).toHaveFocus();
    fireEvent.keyDown(buttons[2] as HTMLElement, { key: "Home" });
    expect(buttons[0]).toHaveFocus();
    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("keeps the tooltip inside the chart at the first and last points", () => {
    const { container } = renderChart([approval, reply]);
    const buttons = periodButtons();
    const tooltip = () =>
      container.querySelector('[data-slot="metrics-tooltip"]');

    expect(tooltip()).toBeNull();
    fireEvent.focus(buttons[0] as HTMLElement);
    expect(tooltip()).toHaveClass("translate-x-0");
    expect(tooltip()).toHaveAttribute("aria-hidden", "true");
    expect(tooltip()).toHaveTextContent(trend.tooFewShort);
    fireEvent.focus(buttons[1] as HTMLElement);
    expect(tooltip()).toHaveClass("-translate-x-1/2");
    fireEvent.focus(buttons[3] as HTMLElement);
    expect(tooltip()).toHaveClass("-translate-x-full");
    fireEvent.blur(buttons[3] as HTMLElement);
    expect(tooltip()).toBeNull();
  });

  it("lifts the pen at a gap, so the line breaks there", () => {
    const { container } = renderChart([approval, reply]);
    const paths = [...container.querySelectorAll("path")];

    expect(paths).toHaveLength(2);
    expect(paths[0]?.getAttribute("d")?.match(/M/gu)).toHaveLength(1);
    expect(paths[1]?.getAttribute("d")?.match(/M/gu)).toHaveLength(2);
  });

  it("gives the table view the same values, with Too few for a gap", () => {
    renderChart([approval, reply]);

    const table = screen.getByRole("table", {
      name: "Approval and reply rate",
      hidden: true,
    });
    expect(
      within(table).getByRole("columnheader", {
        name: trend.weekOf,
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(
      within(table).getAllByText(trend.tooFew, { exact: true }),
    ).toHaveLength(2);
  });

  it("reads Unavailable for one series without drawing it", () => {
    const { container } = renderChart([
      approval,
      { ...reply, unavailable: true, values: [null, null, null, null] },
    ]);

    expect(container.querySelectorAll("path")).toHaveLength(1);
    expect(screen.getByText("Reply rate (unavailable)")).toBeVisible();
    expect(periodButtons()[1]).toHaveAccessibleName(
      `10 Nov: Approval rate 50%, Reply rate ${unavailable.value}`,
    );
  });

  it("replaces a whole unavailable chart with Unavailable and no drawing", () => {
    const { container } = renderChart([approval], { unavailable: true });

    expect(screen.getByText(unavailable.value)).toBeVisible();
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
