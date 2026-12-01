import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-cycle-actions",
  () => ({
    resumeAutonomousSourcingAction: (state: unknown, formData: FormData) =>
      mocks.action(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import { advanceView } from "@/features/autonomous-sourcing/autonomous-sourcing-advance-test-fixtures";
import type { AutonomousSourcingResumeActionErrorCode } from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-action-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingPauseBanner } from "./autonomous-sourcing-pause-banner";

const copy = englishMessages.Product.AutonomousSourcing.role.pause;
const roleId = "00000000-0000-4000-8000-000000000201";
const paused = (
  pauseReason: NonNullable<ReturnType<typeof advanceView>["pauseReason"]>,
  overridable: boolean,
  rest: Parameters<typeof advanceView>[0] = {},
) =>
  advanceView({
    lockVersion: 4,
    overridable,
    pauseReason,
    runNowBlocker: "paused",
    state: "paused",
    ...rest,
  });

function postedFields(call: number): Record<string, string> {
  const formData = mocks.action.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

const resumeButton = () => screen.getByRole("button", { name: copy.resume });

describe("AutonomousSourcingPauseBanner", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.action.mockResolvedValue({ status: "success" });
  });

  it("draws nothing for a Role that is not paused", () => {
    const { container } = renderWithIntl(
      <AutonomousSourcingPauseBanner advance={advanceView()} roleId={roleId} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("names the pause in a labelled region, with the reason and no live alert", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("queue_full", true, { undecidedTotal: 151 })}
        roleId={roleId}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(within(region).getByText(copy.title)).toBeVisible();
    expect(
      within(region).getByText(
        "151 results are waiting for a decision, more than the limit of 150. Decide some to bring the queue back under it, or resume to let one more cycle run first.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["queue_full", true, "151 results are waiting"],
    ["low_approval", true, "The latest cycles had almost no approvals"],
    ["targets_exhausted", false, "Every company on the list has been searched"],
    [
      "monthly_cap_reached",
      false,
      "It resumes by itself on December 1, 2026 (UTC), when the new month starts.",
    ],
    ["role_inactive", false, "This Role isn't active"],
    ["role_brain_not_approved", false, "The Role Brain isn't approved"],
    ["member_paused", false, "A Member paused sourcing for this Role"],
    [
      "weekly_target_met",
      false,
      "This Role reached its weekly approval target",
    ],
  ] as const)(
    "says why %s paused the Role and offers Resume only when it can be lifted",
    (reason, overridable, sentence) => {
      renderWithIntl(
        <AutonomousSourcingPauseBanner
          advance={paused(reason, overridable, { undecidedTotal: 151 })}
          roleId={roleId}
        />,
      );

      expect(screen.getByText(sentence, { exact: false })).toBeVisible();
      expect(screen.queryByRole("button", { name: copy.resume })).toBe(
        overridable ? resumeButton() : null,
      );
    },
  );

  it("says the monthly pause lifts at the next UTC month whatever the viewer's zone", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("monthly_cap_reached", false, {
          monthResetsAt: "2026-02-01T00:00:00.000Z",
        })}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByText(
        "This Role reached its monthly spending limit. It resumes by itself on February 1, 2026 (UTC), when the new month starts.",
      ),
    ).toBeVisible();
  });

  it("tells the weekly target's Monday in the zone the week is counted in, not the viewer's", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("weekly_target_met", false, {
          weekResetsAt: "2026-12-07T06:00:00.000Z",
          weekTimeZone: "America/Chicago",
        })}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByText(
        "This Role reached its weekly approval target. The next cycle can start from December 7, 2026 (America/Chicago). The review queue stays open.",
      ),
    ).toBeVisible();
  });

  it("dates the weekly target by the week's zone even where UTC is still the day before", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("weekly_target_met", false, {
          weekResetsAt: "2026-12-06T11:00:00.000Z",
          weekTimeZone: "Pacific/Auckland",
        })}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByText(
        "This Role reached its weekly approval target. The next cycle can start from December 7, 2026 (Pacific/Auckland). The review queue stays open.",
      ),
    ).toBeVisible();
  });

  it("keeps the monthly date in UTC when the week runs in another zone", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("monthly_cap_reached", false, {
          monthResetsAt: "2026-12-01T00:00:00.000Z",
          weekTimeZone: "America/Chicago",
        })}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByText(
        "This Role reached its monthly spending limit. It resumes by itself on December 1, 2026 (UTC), when the new month starts.",
      ),
    ).toBeVisible();
  });

  it("explains a Member's pause with the reviewing that stays open, and offers no Resume here", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("member_paused", false)}
        roleId={roleId}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(
      within(region).getByText(
        "A Member paused sourcing for this Role. No new cycle starts until it is resumed. The review queue stays open.",
      ),
    ).toBeVisible();
    expect(within(region).queryByRole("button")).toBeNull();
    expect(copy.title).toBe("Autonomous sourcing is paused");
  });

  it("says nothing about the colour of a hold: the reason is words, and the region is named", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("weekly_target_met", false)}
        roleId={roleId}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(region.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(region.textContent).toContain("weekly approval target");
  });

  it("names no number of cycles for the approval pause, because an operator sets how many it takes", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("low_approval", true)}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByRole("region", { name: copy.title }).textContent,
    ).not.toMatch(
      /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:more\s+)?cycles?\b/iu,
    );
    expect(copy.reasons.low_approval).toBe(
      "The latest cycles had almost no approvals, so the engine stopped searching. Resume to try more cycles, or improve the Role Brain and the company list first.",
    );
  });

  it("links the Resume button to the reason it lifts", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("low_approval", true)}
        roleId={roleId}
      />,
    );

    expect(resumeButton()).toHaveAccessibleDescription(
      copy.reasons.low_approval,
    );
  });

  it("posts exactly the Role, the lock version the page was drawn from and a fresh key for each press", async () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("queue_full", true)}
        roleId={roleId}
      />,
    );

    await act(async () => {
      fireEvent.click(resumeButton());
    });
    await act(async () => {
      fireEvent.click(resumeButton());
    });

    expect(mocks.action).toHaveBeenCalledTimes(2);
    expect(Object.keys(postedFields(0)).sort()).toEqual([
      "expectedLockVersion",
      "idempotencyKey",
      "roleId",
    ]);
    expect(postedFields(0).roleId).toBe(roleId);
    expect(postedFields(0).expectedLockVersion).toBe("4");
    expect(postedFields(0).idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(postedFields(1).idempotencyKey).not.toBe(
      postedFields(0).idempotencyKey,
    );
  });

  it("shows pending while the request is in flight and confirms in a status region", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.action.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("queue_full", true)}
        roleId={roleId}
      />,
    );

    await act(async () => {
      fireEvent.click(resumeButton());
    });
    expect(screen.getByRole("button", { name: copy.resuming })).toBeDisabled();

    await act(async () => {
      finish({ status: "success" });
    });
    const shown = await screen.findByText(copy.resumed);
    expect(shown).toBeVisible();
    expect(shown.closest("[role='status']")).not.toBeNull();
    expect(resumeButton()).toBeEnabled();
  });

  it("keeps the confirmation on the page once the pause is gone", async () => {
    const view = (advance: ReturnType<typeof advanceView>) => (
      <AutonomousSourcingPauseBanner advance={advance} roleId={roleId} />
    );
    const { rerender } = renderWithIntl(view(paused("queue_full", true)));

    await act(async () => {
      fireEvent.click(resumeButton());
    });
    rerender(view(advanceView({ lockVersion: 5 })));

    const shown = await screen.findByText(copy.resumed);
    expect(shown).toBeVisible();
    expect(screen.queryByRole("region", { name: copy.title })).toBeNull();
    // The button that had focus is gone, so the confirmation takes it.
    expect(shown).toHaveFocus();
  });

  it.each(
    Object.keys(copy.errors) as AutonomousSourcingResumeActionErrorCode[],
  )("shows a refusal after the page loaded: %s", async (code) => {
    mocks.action.mockResolvedValueOnce({ code, status: "error" });
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("queue_full", true)}
        roleId={roleId}
      />,
    );

    await act(async () => {
      fireEvent.click(resumeButton());
    });

    const shown = await screen.findByText(copy.errors[code]);
    expect(shown).toBeVisible();
    expect(shown.closest("[role='status']")).not.toBeNull();
    expect(shown).toHaveClass("text-destructive");
  });

  it("starts with an empty status region, because the page already says why it paused", () => {
    renderWithIntl(
      <AutonomousSourcingPauseBanner
        advance={paused("queue_full", true)}
        roleId={roleId}
      />,
    );

    expect(document.querySelector("[role='status']")).toBeEmptyDOMElement();
  });
});
