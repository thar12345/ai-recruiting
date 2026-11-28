import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { targetCompaniesSample } from "@/features/v2/sample-data/chat/target-companies";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { TargetCompaniesPart } from "./target-companies-part";

const copy = englishMessages.V2.Chat.parts.targetCompanies;

describe("TargetCompaniesPart", () => {
  it("shows why each company is a target and how open it looks", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <TargetCompaniesPart data={targetCompaniesSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Openness 70 out of 100")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Openness for Quillpay" }),
    ).toBeInTheDocument();
  });
});
