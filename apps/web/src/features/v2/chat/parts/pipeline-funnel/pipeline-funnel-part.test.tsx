import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { pipelineFunnelSample } from "@/features/v2/sample-data/chat/pipeline-funnel";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { PipelineFunnelPart } from "./pipeline-funnel-part";

const copy = englishMessages.V2.Chat.parts.pipelineFunnel;

describe("PipelineFunnelPart", () => {
  it("shows a bar for each stage", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <PipelineFunnelPart data={pipelineFunnelSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(5);
    expect(
      screen.getByRole("progressbar", { name: copy.stage.replied }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Founding Engineer · String, last 30 days"),
    ).toBeInTheDocument();
  });
});
