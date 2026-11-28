import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { candidateProfileSample } from "@/features/v2/sample-data/chat/candidate-profile";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { CandidateProfilePart } from "./candidate-profile-part";

const copy = englishMessages.V2.Chat.parts.candidateProfile;

describe("CandidateProfilePart", () => {
  it("shows the verdict and each must-have with its evidence", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CandidateProfilePart data={candidateProfileSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Tom Okafor" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.verdict.strong)).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: copy.mustHaves }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(copy.status.met)).toHaveLength(2);
    expect(screen.getByText(copy.status.unclear)).toBeInTheDocument();
  });
});
