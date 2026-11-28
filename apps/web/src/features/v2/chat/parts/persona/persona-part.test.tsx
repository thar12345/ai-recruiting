import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { personaSample } from "@/features/v2/sample-data/chat/persona";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { PersonaPart } from "./persona-part";
import type { PersonaData } from "./schema";

const copy = englishMessages.V2.Chat.parts.persona;

const firstVersion: PersonaData = {
  ...personaSample,
  name: "Quillpay",
  version: 1,
  fields: [
    { label: "titles", value: "Senior Software Engineer, Product Engineer" },
    { label: "employment", value: "Current" },
    { label: "experience", value: "3–8 years" },
    { label: "tenure", value: "12 months" },
    { label: "locations", value: "London, remote UK" },
  ],
  rationale: "Layoffs hit engineering.",
  origin: { kind: "agent", cycle: 2, roleBrainVersion: null },
  changes: [],
};

describe("PersonaPart", () => {
  it("shows a first version with its five fields, rationale and origin", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(<PersonaPart data={firstVersion} actions={actions} />);

    expect(
      screen.getByRole("group", { name: `${copy.label} Quillpay` }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Quillpay" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Version 1")).toBeInTheDocument();
    expect(screen.getAllByRole("term")).toHaveLength(5);
    expect(screen.getByText(copy.fields.tenure).tagName).toBe("DT");
    expect(screen.getByText("12 months")).toBeInTheDocument();
    expect(screen.getByText("Layoffs hit engineering.")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: copy.changes }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Written by the agent in cycle 2"),
    ).toBeInTheDocument();
    expect(calls.sendPrompt).toEqual([]);
    expect(calls.openConfirmation).toEqual([]);
  });

  it("lists what a later version changed, with the old value struck through", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <PersonaPart data={personaSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { level: 4, name: copy.changes }),
    ).toBeInTheDocument();
    expect(screen.getByText("Version 2")).toBeInTheDocument();

    const items = screen.getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(
      "Experience: was 2–6 years → now 3–8 years",
    );
    expect(items[1]).toHaveTextContent("Titles: was Software Engineer → now");
    expect(
      Array.from(container.querySelectorAll("del")).map(
        ({ textContent }) => textContent,
      ),
    ).toEqual(["2–6 years", "Software Engineer"]);
    expect(within(items[0]!).getByText(copy.changeWas)).toHaveClass("sr-only");
    expect(within(items[0]!).getByText(copy.changeNow)).toHaveClass("sr-only");
    expect(
      screen.getByText("Rewritten by the agent in cycle 3 after Role Brain v3"),
    ).toBeInTheDocument();
    expect(calls.sendPrompt).toEqual([]);
    expect(calls.confirm).toEqual([]);
  });
});
