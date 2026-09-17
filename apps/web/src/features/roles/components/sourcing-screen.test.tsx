import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingScreen } from "./sourcing-screen";

const sourcing = englishMessages.Product.Role.sourcing;

describe("SourcingScreen preview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("labels the screen as sample data and shows the seeded conversation", () => {
    renderWithIntl(<SourcingScreen />);

    expect(screen.getByText(sourcing.preview.note)).toBeVisible();
    expect(
      screen.getByRole("heading", { name: sourcing.chat.title }),
    ).toBeVisible();
    const log = screen.getByRole("log", { name: sourcing.chat.logLabel });
    expect(within(log).getByText(sourcing.chat.seed.prompt)).toBeVisible();
    expect(within(log).getByText(sourcing.chat.seed.reply)).toBeVisible();
    expect(screen.getByText(sourcing.chat.roleBrain)).toBeVisible();
    expect(screen.getByText(sourcing.chat.companyBrain)).toBeVisible();
  });

  it("shows filters as removable bubbles and ranking on its own tab", () => {
    renderWithIntl(<SourcingScreen />);

    expect(
      screen.getByRole("tab", {
        name: new RegExp(sourcing.strategy.filtersTab),
      }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Excluded: SDR")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove SDR" }));
    expect(screen.queryByText("Excluded: SDR")).not.toBeInTheDocument();
  });

  it("requires approval before a run and returns the candidate table", () => {
    renderWithIntl(<SourcingScreen />);

    const run = screen.getByRole("button", { name: sourcing.run.run });
    expect(run).toBeDisabled();
    expect(run).toHaveAccessibleDescription(sourcing.run.blocked);

    fireEvent.click(
      screen.getByRole("button", { name: sourcing.approval.approve }),
    );
    expect(run).toBeEnabled();

    fireEvent.click(run);
    act(() => {
      vi.runAllTimers();
    });

    const table = screen.getByRole("table");
    for (const column of Object.values(sourcing.results.columns)) {
      expect(
        within(table).getByRole("columnheader", { name: column }),
      ).toBeInTheDocument();
    }
    expect(within(table).getByText("Avery Lindqvist")).toBeInTheDocument();
    expect(screen.getByText("Showing 10 of 300")).toBeInTheDocument();
  });

  it("withdraws approval when the Member sends a new message", () => {
    renderWithIntl(<SourcingScreen />);

    fireEvent.click(
      screen.getByRole("button", { name: sourcing.approval.approve }),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: sourcing.chat.inputLabel }),
      { target: { value: "Only people who closed enterprise deals" } },
    );
    fireEvent.click(screen.getByRole("button", { name: sourcing.chat.send }));

    expect(
      screen.getByText("Only people who closed enterprise deals"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sourcing.run.run }),
    ).toBeDisabled();
    act(() => {
      vi.runAllTimers();
    });
    expect(screen.getByText(sourcing.chat.seed.previewReply)).toBeVisible();
  });
});
