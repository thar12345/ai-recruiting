import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { metricTilesSample } from "@/features/v2/sample-data/chat/metric-tiles";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { MetricTilesPart } from "./metric-tiles-part";

const copy = englishMessages.V2.Chat.parts.metricTiles;

describe("MetricTilesPart", () => {
  it("shows a rate once enough people are counted", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <MetricTilesPart data={metricTilesSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getByText("60%")).toBeInTheDocument();
    expect(screen.getByText("38%")).toBeInTheDocument();
    expect(
      screen.getByText("24 of 40 decided were approved"),
    ).toBeInTheDocument();
  });

  it("shows no rate below the minimum", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <MetricTilesPart
        data={{
          ...metricTilesSample,
          approval: { approved: 3, decided: 9 },
          reply: { replied: 1, contacted: 9 },
        }}
        actions={actions}
      />,
    );

    expect(screen.getAllByText(copy.notEnough)).toHaveLength(2);
    expect(screen.queryByText("33%")).not.toBeInTheDocument();
  });
});
