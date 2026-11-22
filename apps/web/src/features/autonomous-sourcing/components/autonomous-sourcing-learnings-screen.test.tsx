import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-learning-actions",
  () => ({
    saveAutonomousSourcingLearningsAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.save(state, formData),
  }),
);

vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions",
  () => ({ resolveAutonomousSourcingRoleBrainSuggestionAction: vi.fn() }),
);

import englishMessages from "../../../../messages/en.json";
import {
  emptyScreenLearningsView,
  screenLearningsView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-test-fixtures";
import type { AutonomousSourcingLearningsScreenView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";
import { emptyScreenSuggestionsView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-test-fixtures";
import type { AutonomousSourcingRoleBrainSuggestionsState } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingLearningsScreen } from "./autonomous-sourcing-learnings-screen";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings;
const common = englishMessages.Product.Common;
const view = screenLearningsView;
const [first, second, third] = view.lines;

type Posted = Readonly<{
  expectedLockVersion: string;
  expectedVersionId: string;
  idempotencyKey: string;
  lines: readonly { sourceLineId: string | null; text: string }[];
  roleId: string;
}>;
function posted(call = 0): Posted {
  const formData = mocks.save.mock.calls[call]![1] as FormData;
  const fields = Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
  return {
    expectedLockVersion: fields.expectedLockVersion!,
    expectedVersionId: fields.expectedVersionId!,
    idempotencyKey: fields.idempotencyKey!,
    lines: JSON.parse(fields.lines!),
    roleId: fields.roleId!,
  };
}

const saved = { edit: "saved", status: "success" } as const;
const noSuggestions: AutonomousSourcingRoleBrainSuggestionsState = {
  status: "ready",
  view: emptyScreenSuggestionsView,
};
function show(
  shown: AutonomousSourcingLearningsScreenView = view,
  suggestions: AutonomousSourcingRoleBrainSuggestionsState = noSuggestions,
) {
  return renderWithIntl(
    <AutonomousSourcingLearningsScreen
      suggestions={suggestions}
      view={shown}
    />,
  );
}
const addBox = () => screen.getByRole("textbox", { name: copy.add.label });
const addButton = () => screen.getByRole("button", { name: copy.add.submit });
// The suggestions section above the list has a status region of its own, so the
// learnings' is the one that comes last.
const status = () => screen.getAllByRole("status").at(-1)!;
const items = () =>
  within(screen.getByRole("list", { name: copy.listLabel })).getAllByRole(
    "listitem",
  );

describe("AutonomousSourcingLearningsScreen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.save.mockResolvedValue(saved);
  });

  it("has a heading, an intro, the version and a labelled numbered list", () => {
    show();

    expect(
      screen.getByRole("heading", { level: 2, name: copy.title }),
    ).toBeVisible();
    expect(screen.getByText(copy.description)).toBeVisible();
    expect(
      screen.getByText("Version 3, saved by Synthetic Member on Nov 20, 2026."),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: copy.title })).toBeVisible();
    expect(items()).toHaveLength(3);
    expect(items()[0]).toHaveTextContent(first!.text);
    expect(items()[1]).toHaveTextContent(second!.text);
    expect(items()[2]).toHaveTextContent(third!.text);
  });

  it("says where each line came from in words", () => {
    show();

    expect(within(items()[0]!).getByText(copy.origin.agent)).toBeVisible();
    expect(within(items()[1]!).getByText(copy.origin.edited)).toBeVisible();
    expect(within(items()[2]!).getByText(copy.origin.human)).toBeVisible();
  });

  it("words an agent version by the agent", () => {
    show({ ...view, savedByName: null, source: "agent" });
    expect(
      screen.getByText("Version 3, written by the agent on Nov 20, 2026."),
    ).toBeVisible();
  });

  it("shows no version line for a Role with no learnings, and an empty state", () => {
    show(emptyScreenLearningsView);

    expect(screen.getByText(copy.empty.title)).toBeVisible();
    expect(screen.getByText(copy.empty.description)).toBeVisible();
    expect(screen.queryByRole("list", { name: copy.listLabel })).toBeNull();
    expect(screen.queryByText(/^Version /u)).toBeNull();
    expect(addBox()).toBeVisible();
  });

  it("shows how many of the allowed learnings there are, beside the add button", () => {
    show();
    expect(screen.getByText("3 of 15 learnings")).toBeVisible();
  });

  describe("the decisions a learning is based on", () => {
    it("hides them until asked, and says how many", () => {
      show();
      const toggle = within(items()[0]!).getByRole("button", {
        name: "Based on 2 decisions",
      });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText(copy.decisions.superseded)).toBeNull();
      expect(
        within(items()[1]!).queryByRole("button", { name: /Based on/u }),
      ).toBeNull();
    });

    it("lists each decision with its outcome, reasons, verdict, note and date, and no candidate", () => {
      show();
      fireEvent.click(
        within(items()[0]!).getByRole("button", {
          name: "Based on 2 decisions",
        }),
      );

      const decisions = within(
        screen.getByRole("list", { name: copy.decisions.listLabel }),
      ).getAllByRole("listitem");
      expect(decisions).toHaveLength(2);
      expect(decisions[0]).toHaveTextContent(copy.decisions.rejected);
      expect(decisions[0]).toHaveTextContent(
        "Reasons: Wrong level and Location",
      );
      expect(decisions[0]).toHaveTextContent("The judge said: Strong match");
      expect(decisions[0]).toHaveTextContent("Your note: Wrong city entirely");
      expect(decisions[0]).toHaveTextContent("Decided Nov 19, 2026");
      expect(decisions[0]).toHaveTextContent(copy.decisions.superseded);
      expect(decisions[1]).toHaveTextContent(copy.decisions.approved);
      expect(decisions[1]).toHaveTextContent(copy.decisions.noReason);
      expect(decisions[1]).not.toHaveTextContent(copy.decisions.superseded);
      expect(decisions[1]).not.toHaveTextContent("The judge said");
      expect(screen.queryByRole("link")).toBeNull();
    });
  });

  describe("adding a learning", () => {
    it("saves the whole list with the new line last, under the version on screen", async () => {
      show();
      fireEvent.change(addBox(), {
        target: { value: "  Has run a payments team  " },
      });
      fireEvent.click(addButton());

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      const sent = posted();
      expect(sent.roleId).toBe(view.roleId);
      expect(sent.expectedVersionId).toBe(view.versionId);
      expect(sent.expectedLockVersion).toBe("4");
      expect(sent.lines).toEqual([
        { sourceLineId: first!.lineId, text: first!.text },
        { sourceLineId: second!.lineId, text: second!.text },
        { sourceLineId: third!.lineId, text: third!.text },
        { sourceLineId: null, text: "  Has run a payments team  " },
      ]);
      expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    });

    it("sends no version for a Role that has none", async () => {
      show(emptyScreenLearningsView);
      fireEvent.change(addBox(), { target: { value: "First lesson" } });
      fireEvent.click(addButton());

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      expect(posted()).toMatchObject({
        expectedLockVersion: "0",
        expectedVersionId: "",
        lines: [{ sourceLineId: null, text: "First lesson" }],
      });
    });

    it("says it saved and clears the box once the list stores the line", async () => {
      show();
      fireEvent.change(addBox(), { target: { value: "Has run a team" } });
      fireEvent.click(addButton());

      await waitFor(() => expect(status()).toHaveTextContent(copy.saved));
      expect(addBox()).toHaveValue("");
    });

    it("says nothing changed when the list was already as asked", async () => {
      mocks.save.mockResolvedValue({ edit: "unchanged", status: "success" });
      show();
      fireEvent.change(addBox(), { target: { value: "Has run a team" } });
      fireEvent.click(addButton());

      await waitFor(() => expect(status()).toHaveTextContent(copy.unchanged));
    });

    it("keeps the draft and says the list changed when the save is stale", async () => {
      mocks.save.mockResolvedValue({ code: "stale", status: "error" });
      show();
      fireEvent.change(addBox(), { target: { value: "Has run a team" } });
      fireEvent.click(addButton());

      await waitFor(() =>
        expect(status()).toHaveTextContent(copy.errors.stale),
      );
      expect(addBox()).toHaveValue("Has run a team");
    });

    it("names the line and the category of a protected attribute and keeps the draft", async () => {
      mocks.save.mockResolvedValue({
        code: "protected_attribute",
        findings: [{ category: "marital_or_family_status", index: 3 }],
        status: "error",
      });
      show();
      fireEvent.change(addBox(), {
        target: { value: "Prefers candidates without children" },
      });
      fireEvent.click(addButton());

      await waitFor(() =>
        expect(status()).toHaveTextContent(
          "Line 4 mentions marital or family status, which is a protected attribute. Describe the experience or skill instead.",
        ),
      );
      expect(addBox()).toHaveValue("Prefers candidates without children");
      expect(addBox()).toHaveAttribute("aria-invalid", "true");
      expect(addBox().getAttribute("aria-describedby")).toBe(
        status().firstElementChild?.id,
      );
    });

    it("names every refused line", async () => {
      mocks.save.mockResolvedValue({
        code: "protected_attribute",
        findings: [
          { category: "religion", index: 0 },
          { category: "disability", index: 3 },
        ],
        status: "error",
      });
      show();
      fireEvent.change(addBox(), { target: { value: "Avoids a disability" } });
      fireEvent.click(addButton());

      await waitFor(() =>
        expect(status()).toHaveTextContent("Line 1 mentions religion"),
      );
      expect(status()).toHaveTextContent("Line 4 mentions disability");
    });

    it.each([
      [
        { code: "too_many_lines", limit: 3, status: "error" },
        "A Role can have at most 3 learnings. Delete one before adding another.",
      ],
      [
        { code: "empty_line", index: 3, status: "error" },
        "Line 4 is empty. Write something or delete it.",
      ],
      [
        { code: "line_too_long", index: 3, status: "error" },
        "Line 4 is too long. Keep each learning under 300 characters.",
      ],
      [
        { code: "duplicate_line", firstIndex: 0, index: 3, status: "error" },
        "Line 4 says the same as line 1. Keep only one.",
      ],
      [{ code: "invalid", status: "error" }, copy.errors.invalid],
      [{ code: "conflict", status: "error" }, copy.errors.conflict],
      [{ code: "not_found", status: "error" }, copy.errors.notFound],
      [{ code: "unavailable", status: "error" }, copy.errors.unavailable],
    ])("words %j", async (state, sentence) => {
      mocks.save.mockResolvedValue(state);
      show();
      fireEvent.change(addBox(), { target: { value: "Something" } });
      fireEvent.click(addButton());

      await waitFor(() => expect(status()).toHaveTextContent(sentence));
      expect(addBox()).toHaveValue("Something");
    });

    it("says unavailable when the action throws", async () => {
      mocks.save.mockRejectedValue(new Error("synthetic network failure"));
      show();
      fireEvent.change(addBox(), { target: { value: "Something" } });
      fireEvent.click(addButton());

      await waitFor(() =>
        expect(status()).toHaveTextContent(copy.errors.unavailable),
      );
    });

    it("sends the same key again after an unavailable answer, and a new one after a definite one", async () => {
      mocks.save.mockResolvedValueOnce({
        code: "unavailable",
        status: "error",
      });
      mocks.save.mockResolvedValueOnce({ code: "stale", status: "error" });
      show();
      fireEvent.change(addBox(), { target: { value: "Something" } });
      fireEvent.click(addButton());
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(addButton()).toBeEnabled());
      fireEvent.click(addButton());
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(addButton()).toBeEnabled());
      fireEvent.click(addButton());
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(3));

      expect(posted(1).idempotencyKey).toBe(posted(0).idempotencyKey);
      expect(posted(2).idempotencyKey).not.toBe(posted(0).idempotencyKey);
    });

    it("waits for an answer before it takes another save", async () => {
      let answer: (state: unknown) => void = () => undefined;
      mocks.save.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      show();
      fireEvent.change(addBox(), { target: { value: "Something" } });
      fireEvent.click(addButton());

      await waitFor(() => expect(addButton()).toBeDisabled());
      expect(
        within(items()[0]!).getByRole("button", { name: /Edit learning 1/u }),
      ).toBeDisabled();
      answer(saved);
      await waitFor(() => expect(addButton()).toBeEnabled());
    });

    it("disables Add at the limit, says why and sends nothing", () => {
      const lines = Array.from({ length: 15 }, (_, index) => ({
        ...third!,
        lineId: `00000000-0000-4000-8000-${String(900 + index).padStart(12, "0")}`,
        ordinal: index,
        stableKey: `human:${index}`,
        text: `Learning number ${index + 1}`,
      }));
      show({ ...view, lines });

      expect(addButton()).toBeDisabled();
      expect(screen.getByText("15 of 15 learnings")).toBeVisible();
      expect(
        screen.getByText(
          "A Role can have at most 15 learnings. Delete one before adding another.",
        ),
      ).toBeVisible();
      expect(addBox().getAttribute("aria-describedby")).toContain("full");
      fireEvent.click(addButton());
      expect(mocks.save).not.toHaveBeenCalled();
    });
  });

  describe("changing a learning", () => {
    const editButton = (line: number) =>
      screen.getByRole("button", { name: `Edit learning ${line}` });

    it("opens the text in place with Save and Cancel, and Cancel changes nothing", () => {
      show();
      fireEvent.click(editButton(2));

      const box = screen.getByRole("textbox", { name: "Learning 2" });
      expect(box).toHaveValue(second!.text);
      expect(
        screen.getByRole("button", { name: "Save learning 2" }),
      ).toBeVisible();
      fireEvent.change(box, { target: { value: "Something else" } });
      fireEvent.click(
        within(items()[1]!).getByRole("button", { name: common.cancel }),
      );

      expect(screen.queryByRole("textbox", { name: "Learning 2" })).toBeNull();
      expect(items()[1]).toHaveTextContent(second!.text);
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("returns focus to the Edit button after Cancel", async () => {
      show();
      fireEvent.click(editButton(2));
      fireEvent.click(
        within(items()[1]!).getByRole("button", { name: common.cancel }),
      );

      await waitFor(() => expect(editButton(2)).toHaveFocus());
    });

    it("saves the whole list with the line's new text and its source line", async () => {
      show();
      fireEvent.click(editButton(1));
      fireEvent.change(screen.getByRole("textbox", { name: "Learning 1" }), {
        target: { value: "Prefers a platform or infrastructure background" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save learning 1" }));

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      expect(posted().lines).toEqual([
        {
          sourceLineId: first!.lineId,
          text: "Prefers a platform or infrastructure background",
        },
        { sourceLineId: second!.lineId, text: second!.text },
        { sourceLineId: third!.lineId, text: third!.text },
      ]);
      await waitFor(() => expect(status()).toHaveTextContent(copy.saved));
      expect(screen.queryByRole("textbox", { name: "Learning 1" })).toBeNull();
    });

    it("returns focus to the Edit button once the save has been answered", async () => {
      show();
      fireEvent.click(editButton(1));
      fireEvent.change(screen.getByRole("textbox", { name: "Learning 1" }), {
        target: { value: "A changed line" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save learning 1" }));

      await waitFor(() => expect(status()).toHaveTextContent(copy.saved));
      await waitFor(() => expect(editButton(1)).toHaveFocus());
    });

    it("keeps the form open with the draft when the save is refused", async () => {
      mocks.save.mockResolvedValue({
        code: "protected_attribute",
        findings: [{ category: "religion", index: 0 }],
        status: "error",
      });
      show();
      fireEvent.click(editButton(1));
      fireEvent.change(screen.getByRole("textbox", { name: "Learning 1" }), {
        target: { value: "Should be religious" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save learning 1" }));

      await waitFor(() =>
        expect(status()).toHaveTextContent("Line 1 mentions religion"),
      );
      expect(screen.getByRole("textbox", { name: "Learning 1" })).toHaveValue(
        "Should be religious",
      );
    });

    it("keeps the draft of an open form when the page refreshes to a newer version", () => {
      const shown = show();
      fireEvent.click(editButton(2));
      fireEvent.change(screen.getByRole("textbox", { name: "Learning 2" }), {
        target: { value: "A draft that must survive" },
      });

      const refreshed: AutonomousSourcingLearningsScreenView = {
        ...view,
        lines: view.lines.map((line) => ({
          ...line,
          lineId: `${line.lineId.slice(0, -3)}9${line.lineId.slice(-2)}`,
        })),
        lockVersion: "5",
        versionId: "00000000-0000-4000-8000-000000000599",
        versionNumber: 4,
      };
      shown.rerender(
        <AutonomousSourcingLearningsScreen
          suggestions={noSuggestions}
          view={refreshed}
        />,
      );

      expect(screen.getByRole("textbox", { name: "Learning 2" })).toHaveValue(
        "A draft that must survive",
      );
    });

    it("sends the refreshed version and lines when the draft is saved again", async () => {
      mocks.save.mockResolvedValueOnce({ code: "stale", status: "error" });
      const shown = show();
      fireEvent.click(editButton(2));
      fireEvent.change(screen.getByRole("textbox", { name: "Learning 2" }), {
        target: { value: "My version of line two" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save learning 2" }));
      await waitFor(() =>
        expect(status()).toHaveTextContent(copy.errors.stale),
      );

      shown.rerender(
        <AutonomousSourcingLearningsScreen
          suggestions={noSuggestions}
          view={{
            ...view,
            lines: view.lines.map((line) => ({
              ...line,
              lineId: `11111111-1111-4111-8111-${line.lineId.slice(-12)}`,
            })),
            lockVersion: "5",
            versionId: "00000000-0000-4000-8000-000000000599",
            versionNumber: 4,
          }}
        />,
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Save learning 2" }),
        ).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Save learning 2" }));

      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
      expect(posted(1).expectedLockVersion).toBe("5");
      expect(posted(1).expectedVersionId).toBe(
        "00000000-0000-4000-8000-000000000599",
      );
      expect(posted(1).lines[1]).toEqual({
        sourceLineId: `11111111-1111-4111-8111-${second!.lineId.slice(-12)}`,
        text: "My version of line two",
      });
      expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
    });
  });

  describe("deleting a learning", () => {
    const deleteButton = (line: number) =>
      screen.getByRole("button", { name: `Delete learning ${line}` });

    it("asks first, with the text in front of the Member, and Cancel sends nothing", async () => {
      show();
      fireEvent.click(deleteButton(2));

      const dialog = await screen.findByRole("dialog", {
        name: "Delete learning 2?",
      });
      expect(within(dialog).getByText(second!.text)).toBeVisible();
      expect(within(dialog).getByText(copy.delete.description)).toBeVisible();
      fireEvent.click(
        within(dialog).getByRole("button", { name: common.cancel }),
      );

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("saves the list without the line once confirmed, and moves focus to the heading", async () => {
      show();
      fireEvent.click(deleteButton(2));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: copy.delete.confirm }),
      );

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      expect(posted().lines).toEqual([
        { sourceLineId: first!.lineId, text: first!.text },
        { sourceLineId: third!.lineId, text: third!.text },
      ]);
      await waitFor(() => expect(status()).toHaveTextContent(copy.saved));
      await waitFor(() =>
        expect(
          screen.getByRole("heading", { level: 2, name: copy.title }),
        ).toHaveFocus(),
      );
    });

    it("names a refused line by the number it has on screen, not its place in the saved list", async () => {
      mocks.save.mockResolvedValue({
        code: "protected_attribute",
        findings: [{ category: "religion", index: 1 }],
        status: "error",
      });
      show();
      fireEvent.click(deleteButton(2));
      fireEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: copy.delete.confirm,
        }),
      );

      await waitFor(() =>
        expect(status()).toHaveTextContent("Line 3 mentions religion"),
      );
    });

    it("can delete the last learning, which saves an empty list", async () => {
      show({ ...view, lines: [first!] });
      fireEvent.click(deleteButton(1));
      fireEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: copy.delete.confirm,
        }),
      );

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      expect(posted().lines).toEqual([]);
    });
  });
});
