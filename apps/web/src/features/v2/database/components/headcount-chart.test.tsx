import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { sampleDatabase } from "../../sample-data/database";
import { barFraction, HeadcountChart } from "./headcount-chart";

const quillpay = sampleDatabase.companies[0];

function renderChart(series: readonly number[]) {
  return renderWithIntl(
    <HeadcountChart months={sampleDatabase.headcountMonths} series={series} />,
  );
}

describe("HeadcountChart", () => {
  it("draws twelve bars and marks only the latest month at full strength", () => {
    const { container } = renderChart(quillpay?.headcountSeries ?? []);

    const bars = container.querySelectorAll("rect");
    expect(bars).toHaveLength(12);
    expect([...bars].map((bar) => bar.getAttribute("data-latest"))).toEqual([
      ...Array<string>(11).fill("false"),
      "true",
    ]);
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("states the range and every figure outside the picture", () => {
    renderChart(quillpay?.headcountSeries ?? []);

    expect(screen.getByText("Headcount, last 12 months")).toBeVisible();
    expect(screen.getByText("489 → 420")).toBeVisible();
    const table = screen.getByRole("table", { name: "Headcount by month" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(13);
    expect(within(rows[1] as HTMLElement).getAllByRole("cell")).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("Dec489");
    expect(rows[12]).toHaveTextContent("Nov420");
  });

  it("scales from the lowest month at the floor to the highest at full height", () => {
    expect(barFraction(420, 420, 495)).toBeCloseTo(0.15);
    expect(barFraction(495, 420, 495)).toBe(1);
    expect(barFraction(140, 140, 140)).toBe(0.5);
  });

  it("sits a flat series at half height", () => {
    const { container } = renderChart(Array<number>(12).fill(140));

    const heights = [...container.querySelectorAll("rect")].map((bar) =>
      Number(bar.getAttribute("height")),
    );
    expect(new Set(heights)).toEqual(new Set([45]));
  });
});
