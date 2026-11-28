import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { jobProgressSample } from "@/features/v2/sample-data/chat/job-progress";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { JobProgressPart } from "./job-progress-part";

const copy = englishMessages.V2.Chat.parts.jobProgress;

describe("JobProgressPart", () => {
  it("shows the job status and each step", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <JobProgressPart data={jobProgressSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Refreshing talent intelligence" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.running)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: copy.label })).toBeInTheDocument();
    expect(screen.getByText(copy.stepStatus.inProgress)).toBeInTheDocument();
    expect(screen.getByText("2 of 3 sources done")).toBeInTheDocument();
  });
});
