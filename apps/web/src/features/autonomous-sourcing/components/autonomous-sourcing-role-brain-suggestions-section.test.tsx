import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions",
  () => ({
    resolveAutonomousSourcingRoleBrainSuggestionAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.resolve(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import {
  emptyScreenSuggestionsView,
  roleBrainSuggestionFixtureIds,
  screenSuggestionsView,
  suggestionsRoleId,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-test-fixtures";
import type { AutonomousSourcingRoleBrainSuggestionsState } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleBrainSuggestionsSection } from "./autonomous-sourcing-role-brain-suggestions-section";

const copy = englishMessages.Product.AutonomousSourcing.role.learnings;
const suggestions = copy.suggestions;
const ready = (
  view = screenSuggestionsView,
): AutonomousSourcingRoleBrainSuggestionsState => ({ status: "ready", view });

type Posted = Readonly<Record<string, string>>;
function posted(call = 0): Posted {
  const formData = mocks.resolve.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

const dismissedSuccess = {
  resolution: "dismissed",
  status: "success",
} as const;
const subject = "Five years running payment systems";
const dismiss = () =>
  screen.getByRole("button", {
    name: `Dismiss the suggestion about “${subject}”`,
  });
const markDone = () =>
  screen.getByRole("button", {
    name: `Mark the suggestion about “${subject}” as done`,
  });
const status = () => screen.getByRole("status", { name: "" });

function show(state: AutonomousSourcingRoleBrainSuggestionsState = ready()) {
  return renderWithIntl(
    <AutonomousSourcingRoleBrainSuggestionsSection state={state} />,
  );
}

describe("AutonomousSourcingRoleBrainSuggestionsSection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolve.mockResolvedValue(dismissedSuccess);
  });

  it("has a named section with a heading, an intro and the threshold", () => {
    show();
    const region = screen.getByRole("region", { name: suggestions.title });
    expect(
      within(region).getByRole("heading", {
        level: 2,
        name: suggestions.title,
      }),
    ).toBeVisible();
    expect(within(region).getByText(suggestions.description)).toBeVisible();
    expect(
      within(region).getByText(
        "A suggestion appears once 5 decisions point the same way.",
      ),
    ).toBeVisible();
  });

  it("lists the open suggestions in a labelled list, each with its sentence", () => {
    show();
    const list = screen.getByRole("list", { name: suggestions.openLabel });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      within(items[0]!).getByText(/Reviewers approved 6 people/u),
    ).toBeVisible();
    expect(
      within(items[1]!).getByText(/Reviewers rejected 5 people/u),
    ).toBeVisible();
  });

  it("says how to act on a suggestion and what editing the Role Brain does to the engine", () => {
    show();
    expect(screen.getByText(suggestions.howToAccept)).toBeVisible();
    expect(screen.getByText(suggestions.pauseNote)).toBeVisible();
  });

  it("leaves the how-to out when every open suggestion is out of date", () => {
    show(
      ready({
        ...screenSuggestionsView,
        open: screenSuggestionsView.open.map((suggestion) => ({
          ...suggestion,
          outOfDate: true,
        })),
      }),
    );
    expect(screen.queryByText(suggestions.howToAccept)).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss/u })).toBeNull();
  });

  it("shows an empty state, not a blank, when nothing is open", () => {
    show(ready(emptyScreenSuggestionsView));
    expect(screen.getByText(suggestions.empty.title)).toBeVisible();
    expect(screen.getByText(suggestions.empty.description)).toBeVisible();
    expect(
      screen.queryByRole("list", { name: suggestions.openLabel }),
    ).toBeNull();
    expect(screen.queryByText(suggestions.howToAccept)).toBeNull();
  });

  it("warns that a Role Brain edit is waiting for approval, in a status region", () => {
    show(ready({ ...screenSuggestionsView, editPending: true }));
    const banner = screen.getByText(suggestions.editPending);
    expect(banner).toBeVisible();
    expect(banner.closest('[role="status"]')).not.toBeNull();
  });

  it("shows no such warning when no edit waits", () => {
    show();
    expect(screen.queryByText(suggestions.editPending)).toBeNull();
  });

  it("keeps the earlier suggestions behind a disclosure, closed until it is pressed", () => {
    show();
    expect(
      screen.queryByRole("list", { name: suggestions.earlier.listLabel }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Earlier suggestions (2)" }),
    );
    const list = screen.getByRole("list", {
      name: suggestions.earlier.listLabel,
    });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(
      within(list).getByText("Dismissed by Synthetic Member on Nov 11, 2026."),
    ).toBeVisible();
    expect(
      within(list).queryByRole("button", { name: /Dismiss the/u }),
    ).toBeNull();
  });

  it("counts one earlier suggestion in the singular and shows no disclosure for none", () => {
    const shown = show(
      ready({
        ...screenSuggestionsView,
        earlier: [screenSuggestionsView.earlier[0]!],
      }),
    );
    expect(
      screen.getByRole("button", { name: "Earlier suggestion (1)" }),
    ).toBeVisible();
    shown.rerender(
      <AutonomousSourcingRoleBrainSuggestionsSection
        state={ready({ ...screenSuggestionsView, earlier: [] })}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Earlier suggestion/u }),
    ).toBeNull();
  });

  it("dismisses a suggestion with the Role, the suggestion, the lock version it was read at and a new key", async () => {
    show();
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledOnce());
    const fields = posted();
    expect(Object.keys(fields).sort()).toEqual([
      "expectedLockVersion",
      "idempotencyKey",
      "resolution",
      "roleId",
      "suggestionId",
    ]);
    expect(fields).toMatchObject({
      expectedLockVersion: "2",
      resolution: "dismissed",
      roleId: suggestionsRoleId,
      suggestionId: roleBrainSuggestionFixtureIds.mustHave,
    });
    expect(fields.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
  });

  it("marks the other suggestion done at its own lock version", async () => {
    mocks.resolve.mockResolvedValue({ resolution: "done", status: "success" });
    show();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Mark the suggestion about “Changes jobs too often” as done",
      }),
    );
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledOnce());
    expect(posted()).toMatchObject({
      expectedLockVersion: "0",
      resolution: "done",
      suggestionId: roleBrainSuggestionFixtureIds.pick,
    });
    await waitFor(() =>
      expect(status()).toHaveTextContent(suggestions.saved.done),
    );
  });

  it("says what a dismissal did, in a status region, and moves focus to the heading", async () => {
    show();
    fireEvent.click(dismiss());
    await waitFor(() =>
      expect(status()).toHaveTextContent(suggestions.saved.dismissed),
    );
    expect(
      screen.getByRole("heading", { level: 2, name: suggestions.title }),
    ).toHaveFocus();
  });

  it("disables Dismiss and Mark done while a request is on its way", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.resolve.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    show();
    fireEvent.click(dismiss());
    await waitFor(() => expect(dismiss()).toBeDisabled());
    expect(markDone()).toBeDisabled();
    finish(dismissedSuccess);
    await waitFor(() => expect(dismiss()).toBeEnabled());
  });

  it.each([
    ["stale", suggestions.errors.stale],
    ["already_resolved", suggestions.errors.alreadyResolved],
    ["out_of_date", suggestions.errors.outOfDate],
    ["conflict", suggestions.errors.conflict],
    ["invalid", suggestions.errors.invalid],
    ["not_found", suggestions.errors.notFound],
    ["unavailable", suggestions.errors.unavailable],
  ] as const)(
    "says why a %s refusal did not close it, and keeps focus on the button",
    async (code, sentence) => {
      mocks.resolve.mockResolvedValue({ code, status: "error" });
      show();
      fireEvent.click(dismiss());
      await waitFor(() => expect(status()).toHaveTextContent(sentence));
      expect(status().querySelector("p")).toHaveClass("text-destructive");
      await waitFor(() => expect(dismiss()).toBeEnabled());
      expect(
        screen.getByRole("heading", { level: 2, name: suggestions.title }),
      ).not.toHaveFocus();
    },
  );

  it("treats a thrown action as unavailable", async () => {
    mocks.resolve.mockRejectedValue(new Error("down"));
    show();
    fireEvent.click(dismiss());
    await waitFor(() =>
      expect(status()).toHaveTextContent(suggestions.errors.unavailable),
    );
  });

  it("repeats the same request with the same key after an unavailable answer", async () => {
    mocks.resolve.mockResolvedValueOnce({
      code: "unavailable",
      status: "error",
    });
    show();
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledOnce());
    await waitFor(() => expect(dismiss()).toBeEnabled());
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledTimes(2));
    expect(posted(1).idempotencyKey).toBe(posted(0).idempotencyKey);
  });

  it("starts a new key once an answer was definite", async () => {
    mocks.resolve.mockResolvedValueOnce({ code: "stale", status: "error" });
    show();
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledOnce());
    await waitFor(() => expect(dismiss()).toBeEnabled());
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledTimes(2));
    expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });

  it("uses another key for another resolution of the same suggestion", async () => {
    mocks.resolve.mockResolvedValue({ code: "unavailable", status: "error" });
    show();
    fireEvent.click(dismiss());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledOnce());
    await waitFor(() => expect(markDone()).toBeEnabled());
    fireEvent.click(markDone());
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledTimes(2));
    expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });

  it("shows a heading and a destructive notice when the read failed, never an empty list", () => {
    show({ status: "unavailable" });
    expect(
      screen.getByRole("heading", { level: 2, name: suggestions.title }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      suggestions.unavailable,
    );
    expect(screen.queryByText(suggestions.empty.title)).toBeNull();
  });

  it("says a Role that was not found could not be found", () => {
    show({ status: "not_found" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      suggestions.errors.notFound,
    );
  });
});
