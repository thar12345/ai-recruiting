import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { inlineFormSample } from "@/features/v2/sample-data/chat/inline-form";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { InlineFormPart } from "./inline-form-part";

describe("InlineFormPart", () => {
  it("sends the filled-in values as a prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <InlineFormPart data={inlineFormSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "New role" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Role title"), {
      target: { value: "Founding Designer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create role" }));

    expect(calls.sendPrompt).toEqual([
      "Role title: Founding Designer, Company: Harbor, Location: ",
    ]);
  });

  it("does not send while a turn is in flight", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <InlineFormPart data={inlineFormSample} actions={actions} />,
    );
    fireEvent.change(screen.getByLabelText("Role title"), {
      target: { value: "Founding Designer" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "New role" }));

    expect(calls.sendPrompt).toEqual([]);
  });
});
