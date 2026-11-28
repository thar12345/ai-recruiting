import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { trendChartSample } from "@/features/v2/sample-data/chat/trend-chart";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { TrendChartPart } from "./trend-chart-part";

const copy = englishMessages.V2.Chat.parts.trendChart;

describe("TrendChartPart", () => {
  it("gives the values in a table, with a gap for a missing figure", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <TrendChartPart data={trendChartSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Approval rate by week" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("table", { name: copy.label })).toBeInTheDocument();
    expect(screen.getByText("52%")).toBeInTheDocument();
    expect(screen.getByText(copy.noFigure)).toBeInTheDocument();
  });
});
