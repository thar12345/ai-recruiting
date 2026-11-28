import { act, fireEvent, screen, within } from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";

import {
  createInitialSourcingState,
  hasExclusion,
  sourcingReducer,
} from "../../sourcing-state";
import { SettingsView } from "./settings-view";

const copy = englishMessages.V2.Sourcing.settings;

function Harness() {
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );
  const role = state.pe;

  return (
    <V2ShellProvider initialHeldReplyCount={0}>
      <SettingsView
        enabled={role.enabled}
        pause={role.pause}
        monthlyCapUsd={role.monthlyCapUsd}
        weeklyApprovalTarget={role.weeklyApprovalTarget}
        exclusions={role.exclusions}
        hasExclusion={(company) => hasExclusion(role, company)}
        onEnabledChange={(enabled) =>
          dispatch({ roleId: "pe", type: "setEnabled", enabled })
        }
        onCapChange={(monthlyCapUsd) =>
          dispatch({ roleId: "pe", type: "setCap", monthlyCapUsd })
        }
        onTargetChange={(value) =>
          dispatch({ roleId: "pe", type: "setTarget", value })
        }
        onAddExclusion={(company, note) =>
          dispatch({ roleId: "pe", type: "addExclusion", company, note })
        }
      />
    </V2ShellProvider>
  );
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(700);
  });
}

describe("SettingsView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows autonomous sourcing as a switch, with a status in words", () => {
    renderWithIntl(<Harness />);
    const sourcingSwitch = screen.getByRole("switch", {
      name: copy.auto.title,
    });

    expect(sourcingSwitch).toBeChecked();
    expect(screen.getByText(copy.auto.status.paused)).toBeVisible();

    fireEvent.click(sourcingSwitch);

    expect(sourcingSwitch).not.toBeChecked();
    expect(screen.getByText(copy.auto.status.off)).toBeVisible();

    fireEvent.click(sourcingSwitch);

    expect(screen.getByText(copy.auto.status.paused)).toBeVisible();
  });

  it("picks a monthly cap", () => {
    renderWithIntl(<Harness />);
    const group = screen.getByRole("group", { name: copy.cap.title });

    expect(within(group).getByRole("button", { name: "$500" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(group).getByRole("button", { name: "$1,000" }));
    expect(
      within(group).getByRole("button", { name: "$1,000" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "$500" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    fireEvent.click(
      within(group).getByRole("button", { name: copy.cap.noCap }),
    );
    expect(
      within(group).getByRole("button", { name: copy.cap.noCap }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("steps the weekly approval target between 1 and 50", () => {
    renderWithIntl(<Harness />);
    const lower = screen.getByRole("button", { name: copy.target.lower });
    const raise = screen.getByRole("button", { name: copy.target.raise });
    const value = screen.getByText("8", { selector: "output" });

    fireEvent.click(raise);
    expect(value).toHaveTextContent("9");
    fireEvent.click(lower);
    fireEvent.click(lower);
    expect(value).toHaveTextContent("7");

    for (let step = 0; step < 10; step += 1) fireEvent.click(lower);

    expect(value).toHaveTextContent("1");
    expect(lower).toHaveAttribute("aria-disabled", "true");
    expect(raise).not.toHaveAttribute("aria-disabled", "true");

    for (let step = 0; step < 60; step += 1) fireEvent.click(raise);

    expect(value).toHaveTextContent("50");
    expect(raise).toHaveAttribute("aria-disabled", "true");
    expect(value).toHaveAttribute("aria-live", "polite");
  });

  it("adds an exclusion as a Member, refusing a duplicate", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.exclusions.add }));
    const dialog = screen.getByRole("dialog", {
      name: copy.exclusions.modal.title,
    });

    fireEvent.change(
      within(dialog).getByLabelText(copy.exclusions.modal.company),
      {
        target: { value: "string" },
      },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.exclusions.modal.save }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.exclusions.modal.duplicate,
    );

    fireEvent.change(
      within(dialog).getByLabelText(copy.exclusions.modal.company),
      {
        target: { value: "Mosaic Data" },
      },
    );
    fireEvent.change(
      within(dialog).getByLabelText(copy.exclusions.modal.note),
      {
        target: { value: "Competitor" },
      },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.exclusions.modal.save }),
    );
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    const added = screen.getByText("Mosaic Data").closest("li");
    expect(added).toHaveTextContent(copy.exclusions.kind.member);
    expect(added).toHaveTextContent("Competitor");
  });

  it("shows the error when the exclusion is fail", async () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: copy.exclusions.add }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(
      within(dialog).getByLabelText(copy.exclusions.modal.company),
      {
        target: { value: "fail" },
      },
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.exclusions.modal.save }),
    );
    await settle();

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      copy.exclusions.modal.error,
    );
  });

  it("shows the global policy as read-only facts", () => {
    renderWithIntl(<Harness />);

    const cap = screen.getByText(copy.policy.fields.spendCapPerCycle);
    expect(cap.closest("div")).toHaveTextContent("$75");
    expect(
      screen.getByText(copy.policy.fields.rejectionSampleRate).closest("div"),
    ).toHaveTextContent("10%");
    expect(
      screen.getByText(copy.policy.fields.pauseQueueAbove).closest("div"),
    ).toHaveTextContent("150");
  });
});
