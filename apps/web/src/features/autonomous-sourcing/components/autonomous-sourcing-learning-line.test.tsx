import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-learning-actions",
  () => ({ saveAutonomousSourcingLearningsAction: vi.fn() }),
);

import englishMessages from "../../../../messages/en.json";
import {
  emptyScreenLearningsView,
  screenLearningsView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-test-fixtures";
import type { AutonomousSourcingLearningLineView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingLearningEdits } from "./autonomous-sourcing-learning-edits";
import { AutonomousSourcingLearningLine } from "./autonomous-sourcing-learning-line";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings;
const [agent, edited, written] = screenLearningsView.lines as [
  AutonomousSourcingLearningLineView,
  AutonomousSourcingLearningLineView,
  AutonomousSourcingLearningLineView,
];

function show(
  line: AutonomousSourcingLearningLineView,
  options: { editing?: boolean } = {},
) {
  const handlers = {
    onCancel: vi.fn(),
    onDelete: vi.fn(),
    onEdit: vi.fn(),
    onSaveText: vi.fn(),
  };
  renderWithIntl(
    <AutonomousSourcingLearningEdits view={emptyScreenLearningsView}>
      <ol>
        <AutonomousSourcingLearningLine
          editing={options.editing ?? false}
          limit={15}
          line={line}
          lineMaxLength={300}
          {...handlers}
        />
      </ol>
    </AutonomousSourcingLearningEdits>,
  );
  return handlers;
}

describe("AutonomousSourcingLearningLine", () => {
  it.each([
    [agent, copy.origin.agent],
    [edited, copy.origin.edited],
    [written, copy.origin.human],
  ])("labels %o with its origin in words", (line, label) => {
    show(line);
    expect(screen.getByText(line.text)).toBeVisible();
    expect(screen.getByText(label)).toBeVisible();
    for (const other of Object.values(copy.origin)) {
      if (other !== label) expect(screen.queryByText(other)).toBeNull();
    }
  });

  it("names its Edit and Delete buttons by the line number and calls their handlers", () => {
    const handlers = show(edited);
    fireEvent.click(screen.getByRole("button", { name: "Edit learning 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete learning 2" }));
    expect(handlers.onEdit).toHaveBeenCalledOnce();
    expect(handlers.onDelete).toHaveBeenCalledOnce();
  });

  it("shows no disclosure for a line with no decisions", () => {
    show(written);
    expect(screen.queryByRole("button", { name: /Based on/u })).toBeNull();
  });

  it("counts the decisions in a singular and a plural", () => {
    show({ ...agent, decisions: [agent.decisions[0]!] });
    expect(
      screen.getByRole("button", { name: "Based on 1 decision" }),
    ).toBeVisible();
  });

  it("opens the decisions with their outcome as a word, not only a colour", () => {
    show(agent);
    fireEvent.click(
      screen.getByRole("button", { name: "Based on 2 decisions" }),
    );
    const list = screen.getByRole("list", { name: copy.decisions.listLabel });
    expect(within(list).getByText(copy.decisions.rejected)).toBeVisible();
    expect(within(list).getByText(copy.decisions.approved)).toBeVisible();
    expect(within(list).getByText(copy.decisions.superseded)).toBeVisible();
  });

  it("shows the form in place of the text and without Edit and Delete while it is open", () => {
    show(edited, { editing: true });
    expect(screen.getByRole("textbox", { name: "Learning 2" })).toHaveValue(
      edited.text,
    );
    expect(screen.queryByRole("button", { name: /Edit learning/u })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Delete learning/u }),
    ).toBeNull();
  });
});
