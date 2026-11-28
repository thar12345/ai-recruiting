import { act, fireEvent, screen, within } from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleAccount } from "../../../sample-data/shared";
import {
  createInitialSourcingState,
  sourcingReducer,
} from "../../sourcing-state";
import { PersonasView } from "./personas-view";

const copy = englishMessages.V2.Sourcing.personas;

function Harness({ empty = false }: Readonly<{ empty?: boolean }>) {
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );

  return (
    <PersonasView
      personas={empty ? [] : state.fe.personas}
      onSave={(personaId, fields) =>
        dispatch({
          roleId: "fe",
          type: "savePersona",
          personaId,
          fields,
          editor: sampleAccount.name,
        })
      }
    />
  );
}

function card(company: string) {
  return screen
    .getByRole("heading", { name: company, hidden: true })
    .closest("li");
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(700);
  });
}

describe("PersonasView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows one card per target company with its fields and its origin", () => {
    renderWithIntl(<Harness />);

    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3);
    const corvid = card("Corvid Labs");
    expect(corvid).toHaveTextContent("Version 2");
    expect(corvid).toHaveTextContent(
      "Software Engineer, Senior Software Engineer, Full-stack Engineer",
    );
    expect(corvid).toHaveTextContent("3–8 years");
    expect(corvid).toHaveTextContent("12 months");
    expect(corvid).toHaveTextContent(copy.values.currentOrFormer);
    expect(corvid).toHaveTextContent(
      "Written by the agent in cycle 3, after Role Brain version 3",
    );
    expect(card("Quillpay")).toHaveTextContent(
      "Written by the agent in cycle 2",
    );
    expect(card("Tessellate")).toHaveTextContent("Edited by Your Name");
  });

  it("edits a persona into a new version written by the Member", async () => {
    renderWithIntl(<Harness />);
    const edit = screen.getByRole("button", {
      name: "Edit the Quillpay persona",
    });

    edit.focus();
    fireEvent.click(edit);

    const dialog = screen.getByRole("dialog", {
      name: "Edit the Quillpay persona",
    });
    fireEvent.change(within(dialog).getByLabelText(copy.modal.titles), {
      target: { value: "Staff Engineer, Product Engineer" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );

    expect(
      within(dialog).getByRole("button", { name: copy.modal.saving }),
    ).toHaveAttribute("aria-disabled", "true");

    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    const quillpay = card("Quillpay");
    expect(quillpay).toHaveTextContent("Version 2");
    expect(quillpay).toHaveTextContent("Staff Engineer, Product Engineer");
    expect(quillpay).toHaveTextContent("Edited by Your Name");
    expect(edit).toHaveFocus();
  });

  it("shows an error and keeps the modal open when the save fails", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit the Quillpay persona" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(copy.modal.rationale), {
      target: { value: "fail" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );
    await settle();

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.modal.error,
    );
    expect(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    ).not.toHaveAttribute("aria-disabled", "true");
    expect(card("Quillpay")).toHaveTextContent("Version 1");
  });

  it("will not save a persona with no title", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit the Quillpay persona" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(copy.modal.titles), {
      target: { value: " , " },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.modal.save }),
    );

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.modal.needFields,
    );
  });

  it("closes on Cancel without changing anything", async () => {
    renderWithIntl(<Harness />);
    const edit = screen.getByRole("button", {
      name: "Edit the Quillpay persona",
    });
    edit.focus();
    fireEvent.click(edit);

    fireEvent.click(screen.getByRole("button", { name: copy.modal.cancel }));
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(card("Quillpay")).toHaveTextContent("Version 1");
    expect(edit).toHaveFocus();
  });

  it("explains an empty list", () => {
    renderWithIntl(<Harness empty />);

    expect(screen.getByText(copy.empty)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Edit the/u })).toBeNull();
  });
});
