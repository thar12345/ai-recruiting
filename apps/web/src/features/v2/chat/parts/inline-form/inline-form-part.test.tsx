import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  inlineFormCompanySample,
  inlineFormHarborSample,
  inlineFormSample,
} from "@/features/v2/sample-data/chat/inline-form";
import { IntlTestProvider } from "@/test/render-with-intl";

import type { V2ChatPartActions } from "../actions";
import { recordingV2ChatPartActions } from "../recording-actions";
import type { V2ConfirmationState } from "../script";
import { InlineFormPart } from "./inline-form-part";
import type { InlineFormData } from "./schema";

const roleProposal = inlineFormSample.proposalId;
const companyProposal = inlineFormCompanySample.proposalId;

function view(data: InlineFormData, actions: V2ChatPartActions) {
  return (
    <IntlTestProvider>
      <InlineFormPart data={data} actions={actions} />
    </IntlTestProvider>
  );
}

function setup(
  data: InlineFormData,
  state: V2ConfirmationState = { status: "pending" },
) {
  const states: Record<string, V2ConfirmationState> = {
    [data.proposalId]: state,
  };
  const recorder = recordingV2ChatPartActions(states);
  const rendered = render(view(data, recorder.actions));

  return {
    ...recorder,
    rerenderWith(next: V2ConfirmationState) {
      states[data.proposalId] = next;
      rendered.rerender(view(data, recorder.actions));
    },
  };
}

function field(name: string) {
  return screen.getByRole("textbox", { name });
}

function type(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
}

const submitButton = () =>
  screen.getByRole("button", { name: inlineFormSample.submitLabel });

describe("InlineFormPart, empty", () => {
  it("labels every field and marks the required ones", () => {
    setup(inlineFormSample);

    expect(screen.getByText("A few details")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "New role" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "New role" })).toBeInTheDocument();
    expect(field("Role title")).toHaveAttribute("aria-required", "true");
    expect(field("Company")).toHaveValue("String");
    expect(field("Hiring manager")).not.toHaveAttribute("aria-required");
    expect(field("Location")).toHaveAttribute("placeholder", "Optional");
  });

  it("prefills Harbor from its own payload", () => {
    setup(inlineFormHarborSample);

    expect(field("Company")).toHaveValue("Harbor");
  });
});

describe("InlineFormPart, missing a required field", () => {
  it("shows the error, focuses the field and does not confirm", () => {
    const { calls } = setup(inlineFormSample);

    fireEvent.click(submitButton());

    const input = field("Role title");
    const alert = screen.getByRole("alert");

    expect(alert).toHaveTextContent("Enter role title.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(input).toHaveFocus();
    expect(calls.confirm).toEqual([]);
  });

  it("clears the error as soon as the field is fixed", () => {
    setup(inlineFormSample);

    fireEvent.click(submitButton());
    type("Role title", "Founding Designer");

    expect(screen.queryByRole("alert")).toBeNull();
    expect(field("Role title")).not.toHaveAttribute("aria-invalid");
  });

  it("asks for a valid website on the company form", () => {
    const { calls } = setup(inlineFormCompanySample);

    type("Company name", "Juniper Labs");
    type("Website", "juniper");
    fireEvent.click(screen.getByRole("button", { name: "Add company" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid website.",
    );
    expect(field("Website")).toHaveFocus();
    expect(calls.confirm).toEqual([]);
  });
});

describe("InlineFormPart, running and done", () => {
  it("confirms once, then locks the form while it runs", () => {
    const { calls, rerenderWith } = setup(inlineFormSample);

    type("Role title", "Founding Designer");
    fireEvent.click(submitButton());
    expect(calls.confirm).toEqual([roleProposal]);

    rerenderWith({ status: "running" });
    fireEvent.click(submitButton());
    fireEvent.click(submitButton());

    expect(calls.confirm).toEqual([roleProposal]);
    expect(submitButton()).toHaveAttribute("aria-disabled", "true");
    expect(field("Role title")).toHaveAttribute("readonly");
    expect(screen.getByRole("status")).toHaveTextContent("Working…");
  });

  it("replaces the form with a note, focuses it and toasts once", () => {
    const { calls, rerenderWith } = setup(inlineFormSample);

    type("Role title", "  Founding Designer ");
    fireEvent.click(submitButton());
    rerenderWith({ status: "running" });
    rerenderWith({ status: "done", summary: "Done." });

    const note = screen.getByRole("status");

    expect(note).toHaveTextContent(
      "Founding Designer at String was created as a Draft.",
    );
    expect(note).toHaveFocus();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(calls.showToast).toEqual([
      "Founding Designer at String was created as a Draft.",
    ]);

    rerenderWith({ status: "done", summary: "Done." });
    expect(calls.showToast).toHaveLength(1);
  });

  it("shows the proposal's own summary, with no toast or focus, after a remount", () => {
    const { calls } = setup(inlineFormSample, {
      status: "done",
      summary: "The role was created as a Draft.",
    });

    const note = screen.getByRole("status");

    expect(note).toHaveTextContent("The role was created as a Draft.");
    expect(note).not.toHaveFocus();
    expect(calls.showToast).toEqual([]);
  });

  it("adds a company and says so", () => {
    const { calls, rerenderWith } = setup(inlineFormCompanySample);

    type("Company name", "Juniper Labs");
    fireEvent.click(screen.getByRole("button", { name: "Add company" }));
    expect(calls.confirm).toEqual([companyProposal]);

    rerenderWith({ status: "running" });
    rerenderWith({ status: "done", summary: "The company was added." });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Juniper Labs was added.",
    );
    expect(calls.showToast).toEqual(["Juniper Labs was added."]);
  });
});

describe("InlineFormPart, failed and cancelled", () => {
  it("shows the reason above the form and submits again as Try again", () => {
    const { calls } = setup(inlineFormSample, {
      status: "failed",
      reason: "The role could not be created.",
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "That did not go through. The role could not be created.",
    );
    type("Role title", "Founding Designer");
    fireEvent.click(submitButton());

    expect(calls.confirm).toEqual([roleProposal]);
  });

  it("shows the cancelled copy and no form", () => {
    setup(inlineFormSample, { status: "cancelled" });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Cancelled. Nothing was created.",
    );
    expect(screen.queryByRole("form")).toBeNull();
  });
});
