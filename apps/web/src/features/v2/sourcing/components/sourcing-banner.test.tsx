import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";

import type { SamplePause } from "../../sample-data/sourcing";
import { SourcingBanner } from "./sourcing-banner";

const copy = englishMessages.V2.Sourcing.banner;
const pauseCopy = englishMessages.Product.AutonomousSourcing.role.pause;

function renderBanner(
  props: Partial<Parameters<typeof SourcingBanner>[0]> = {},
) {
  const onResume = vi.fn();
  const onTurnOn = vi.fn();

  renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <SourcingBanner
        enabled
        pause={null}
        onResume={onResume}
        onTurnOn={onTurnOn}
        {...props}
      />
    </V2ShellProvider>,
  );

  return { onResume, onTurnOn };
}

const pauses: readonly {
  expected: string;
  pause: SamplePause;
  resumable: boolean;
}[] = [
  {
    pause: { reason: "queue_full", count: 160, limit: 150 },
    resumable: true,
    expected:
      "160 results are waiting for a decision, more than the limit of 150.",
  },
  {
    pause: { reason: "low_approval" },
    resumable: true,
    expected: pauseCopy.reasons.low_approval,
  },
  {
    pause: { reason: "targets_exhausted" },
    resumable: false,
    expected: pauseCopy.reasons.targets_exhausted,
  },
  {
    pause: { reason: "monthly_cap_reached", date: "1 Dec 2026" },
    resumable: false,
    expected: "resumes by itself on 1 Dec 2026 (UTC)",
  },
  {
    pause: { reason: "role_inactive" },
    resumable: false,
    expected: pauseCopy.reasons.role_inactive,
  },
  {
    pause: { reason: "role_brain_not_approved" },
    resumable: false,
    expected: pauseCopy.reasons.role_brain_not_approved,
  },
];

describe("SourcingBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows nothing while sourcing runs", () => {
    renderBanner();

    expect(screen.queryByText(copy.pausedPrefix)).toBeNull();
    expect(screen.queryByText(copy.off)).toBeNull();
  });

  it("says sourcing is off and turns it on", () => {
    const { onTurnOn } = renderBanner({
      enabled: false,
      pause: { reason: "low_approval" },
    });

    expect(screen.getAllByRole("status")[0]).toHaveTextContent(copy.off);
    expect(screen.queryByText(copy.pausedPrefix)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: copy.turnOn }));

    expect(onTurnOn).toHaveBeenCalledOnce();
  });

  it.each(pauses)(
    "explains the $pause.reason pause, and offers Resume only if it can be resumed",
    ({ expected, pause, resumable }) => {
      renderBanner({ pause });

      const status = screen.getAllByRole("status")[0];
      expect(status).toHaveTextContent(copy.pausedPrefix);
      expect(status).toHaveTextContent(expected);
      expect(
        screen.queryByRole("button", { name: pauseCopy.resume }) !== null,
      ).toBe(resumable);
    },
  );

  it("resumes after a short wait, then clears the pause and says so", async () => {
    const { onResume } = renderBanner({ pause: { reason: "low_approval" } });

    fireEvent.click(screen.getByRole("button", { name: pauseCopy.resume }));

    const pending = screen.getByRole("button", { name: pauseCopy.resuming });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(onResume).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });

    expect(onResume).toHaveBeenCalledOnce();
    expect(screen.getByText(pauseCopy.resumed)).toBeVisible();
  });
});
