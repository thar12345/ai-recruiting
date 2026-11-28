import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  roleBrainMustHavesSample,
  roleBrainSample,
} from "@/features/v2/sample-data/chat/role-brain";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { RoleBrainPart } from "./role-brain-part";
import type { RoleBrainData } from "./schema";

const copy = englishMessages.V2.Chat.parts.roleBrain;

function renderBrain(data: RoleBrainData = roleBrainSample) {
  const { actions, calls } = recordingV2ChatPartActions();

  renderWithIntl(<RoleBrainPart data={data} actions={actions} />);

  return calls;
}

function toggle() {
  return screen.getByRole("button", { name: /^Show / });
}

describe("RoleBrainPart collapsed", () => {
  it("shows the role, the version line and the first three sections", () => {
    renderBrain();

    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Version 3 · Updated Nov 18 from the kickoff call"),
    ).toBeInTheDocument();
    for (const title of ["Must-haves", "Nice-to-haves", "Dealbreakers"]) {
      expect(
        screen.getByRole("heading", { level: 4, name: title }),
      ).toBeVisible();
    }
    expect(
      screen.queryByRole("heading", { level: 4, name: "Compensation" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 4, name: "Location" }),
    ).not.toBeInTheDocument();
  });

  it("offers every section on a button that starts closed", () => {
    renderBrain();

    expect(toggle()).toHaveTextContent("Show all 5 sections");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(
      document.getElementById(toggle().getAttribute("aria-controls") ?? ""),
    ).not.toBeVisible();
  });
});

describe("RoleBrainPart expanded", () => {
  it("shows every section, keeps focus on the button and closes again", () => {
    renderBrain();
    const button = toggle();

    button.focus();
    fireEvent.click(button);

    for (const title of ["Compensation", "Location"]) {
      expect(
        screen.getByRole("heading", { level: 4, name: title }),
      ).toBeVisible();
    }
    expect(button).toHaveTextContent(copy.showLess);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveFocus();
    expect(
      document.getElementById(button.getAttribute("aria-controls") ?? ""),
    ).toBeVisible();

    fireEvent.click(button);

    expect(button).toHaveTextContent("Show all 5 sections");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("heading", { level: 4, name: "Location" }),
    ).not.toBeInTheDocument();
  });
});

describe("RoleBrainPart with a short brain", () => {
  it("shows its section and no button", () => {
    renderBrain(roleBrainMustHavesSample);

    expect(
      screen.getByRole("heading", { level: 4, name: "Must-haves" }),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("RoleBrainPart sources", () => {
  it("names a source for every item, with the quote when there is one", () => {
    renderBrain();
    fireEvent.click(toggle());

    const items = screen.getAllByRole("listitem");
    const itemCount = roleBrainSample.sections.reduce(
      (total, { items: list }) => total + list.length,
      0,
    );

    expect(items).toHaveLength(itemCount);
    for (const item of items) {
      expect(within(item).getByText(copy.citation.label)).toHaveClass(
        "sr-only",
      );
    }
    expect(
      screen.getByText(
        "“They have to have shipped real TypeScript, not just side projects.” Kickoff call",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Client deck, slide 4")).toBeInTheDocument();
  });
});

describe("RoleBrainPart version line", () => {
  it.each([
    ["kickoffCall", "from the kickoff call"],
    ["clientDocument", "from a client document"],
    ["member", "by you"],
  ] as const)("says %s as %s", (updatedVia, words) => {
    renderBrain({ ...roleBrainSample, updatedVia });

    expect(
      screen.getByText(`Version 3 · Updated Nov 18 ${words}`),
    ).toBeInTheDocument();
  });
});

describe("RoleBrainPart actions", () => {
  it("calls no action", () => {
    const calls = renderBrain();

    fireEvent.click(toggle());

    expect(calls).toEqual({
      sendPrompt: [],
      openConfirmation: [],
      confirm: [],
      cancel: [],
      linkTo: [],
      showToast: [],
    });
  });
});
