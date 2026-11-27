import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-company-actions",
  () => ({
    refreshAutonomousSourcingTargetListAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.action(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingTargetListBuildPanelView,
  AutonomousSourcingTargetListBuildSummaryView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingTargetListBuildStatus } from "./autonomous-sourcing-target-list-build-status";

const copy = englishMessages.Product.AutonomousSourcing.role.companies;
const roleId = "00000000-0000-4000-8000-000000000201";

const summary = (
  overrides: Partial<AutonomousSourcingTargetListBuildSummaryView> = {},
): AutonomousSourcingTargetListBuildSummaryView => ({
  completedAt: "2026-11-21T10:05:00.000Z",
  counts: { added: 2, excluded: 1, merged: 1, notChecked: 0, notConfirmed: 1 },
  cycleStartOutcome: "opened",
  errorCode: null,
  key: "built",
  requestedAt: "2026-11-21T10:00:00.000Z",
  ...overrides,
});
const loaded = (
  build: AutonomousSourcingTargetListBuildSummaryView | null,
  refresh: Extract<
    AutonomousSourcingTargetListBuildPanelView,
    { status: "loaded" }
  >["refresh"] = { allowed: true, blocker: null },
): AutonomousSourcingTargetListBuildPanelView => ({
  build,
  refresh,
  status: "loaded",
});

const refreshButton = () =>
  screen.getByRole("button", { name: copy.refresh.button });
const render = (panel: AutonomousSourcingTargetListBuildPanelView) =>
  renderWithIntl(
    <AutonomousSourcingTargetListBuildStatus panel={panel} roleId={roleId} />,
  );

function postedFields(call: number): Record<string, string> {
  const formData = mocks.action.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

describe("AutonomousSourcingTargetListBuildStatus", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.action.mockResolvedValue({ running: false, status: "success" });
  });

  it("says the list was never built, under a heading, and offers Refresh", () => {
    render(loaded(null));
    expect(
      screen.getByRole("heading", { level: 2, name: copy.build.heading }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(copy.build.none);
    expect(refreshButton()).toBeEnabled();
  });

  it("says a build is in progress and when it started", () => {
    render(
      loaded(
        summary({ completedAt: null, cycleStartOutcome: null, key: "running" }),
      ),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Building the list. Started Nov 21, 2026, 10:00 AM UTC.",
    );
  });

  it("says what a finished build added, merged, could not confirm and excluded, and that the first cycle started", () => {
    render(loaded(summary()));
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      "Built Nov 21, 2026, 10:05 AM UTC: 2 added, 1 already listed, 1 name couldn't be confirmed, 1 company excluded.",
    );
    expect(status).toHaveTextContent(copy.build.cycle.opened);
  });

  it("pluralises the names that could not be confirmed and says how many were not checked", () => {
    render(
      loaded(
        summary({
          counts: {
            added: 0,
            excluded: 3,
            merged: 0,
            notChecked: 2,
            notConfirmed: 4,
          },
          cycleStartOutcome: null,
        }),
      ),
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      "0 added, 0 already listed, 4 names couldn't be confirmed, 3 companies excluded.",
    );
    expect(status).toHaveTextContent(
      "2 names weren't checked before the build ended.",
    );
    expect(status).not.toHaveTextContent(/first cycle/u);
  });

  it.each(Object.keys(copy.build.cycle) as (keyof typeof copy.build.cycle)[])(
    "says what the first cycle did: %s",
    (outcome) => {
      render(loaded(summary({ cycleStartOutcome: outcome })));
      expect(screen.getByRole("status")).toHaveTextContent(
        copy.build.cycle[outcome],
      );
    },
  );

  it("says a failed build left the list unchanged, with its reason in words", () => {
    render(
      loaded(
        summary({
          cycleStartOutcome: "no_target_companies",
          errorCode: "prompt_unavailable",
          key: "failed",
        }),
      ),
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      "The last build failed (the recommendation step isn't switched on yet). The list below is unchanged.",
    );
    expect(status).toHaveTextContent(copy.build.cycle.no_target_companies);
  });

  it.each(
    Object.keys(copy.build.reasons) as (keyof typeof copy.build.reasons)[],
  )("words the failure reason %s", (errorCode) => {
    render(loaded(summary({ errorCode, key: "failed" })));
    expect(screen.getByRole("status")).toHaveTextContent(
      copy.build.reasons[errorCode],
    );
  });

  it("shows a failed read of the status as an alert and no button", () => {
    render({ status: "unavailable" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.build.unavailable.title,
    );
    expect(
      screen.queryByRole("button", { name: copy.refresh.button }),
    ).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("disables Refresh with the reason beside it while the database would refuse it", () => {
    render(loaded(null, { allowed: false, blocker: "monthly_cap_reached" }));
    expect(refreshButton()).toBeDisabled();
    expect(refreshButton()).toHaveAccessibleDescription(
      copy.refresh.blockers.monthly_cap_reached,
    );
    expect(
      screen.getByText(copy.refresh.blockers.monthly_cap_reached),
    ).toBeVisible();
  });

  it("posts the Role and a fresh key on each press, and says a build is starting", async () => {
    render(loaded(null));
    refreshButton().focus();
    expect(refreshButton()).toHaveFocus();
    fireEvent.click(refreshButton());

    expect(await screen.findByText(copy.refresh.requested)).toBeVisible();
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(Object.keys(postedFields(0)).sort()).toEqual([
      "idempotencyKey",
      "roleId",
    ]);
    expect(postedFields(0).roleId).toBe(roleId);

    fireEvent.click(refreshButton());
    await screen.findByText(copy.refresh.requested);
    await vi.waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(2));
    expect(postedFields(1).idempotencyKey).not.toBe(
      postedFields(0).idempotencyKey,
    );
  });

  it("says a build was already running when the press found one", async () => {
    mocks.action.mockResolvedValue({ running: true, status: "success" });
    render(loaded(null));
    fireEvent.click(refreshButton());
    expect(await screen.findByText(copy.refresh.running)).toBeVisible();
  });

  it.each([
    ["invalid", copy.refresh.errors.invalid],
    ["not_found", copy.refresh.errors.not_found],
    ["conflict", copy.refresh.errors.conflict],
    ["unavailable", copy.refresh.errors.unavailable],
    ["not_enabled", copy.refresh.blockers.not_enabled],
    ["paused", copy.refresh.blockers.paused],
    ["role_inactive", copy.refresh.blockers.role_inactive],
    ["role_brain_not_approved", copy.refresh.blockers.role_brain_not_approved],
    ["company_brain_missing", copy.refresh.blockers.company_brain_missing],
    ["seniority_band_missing", copy.refresh.blockers.seniority_band_missing],
    ["monthly_cap_reached", copy.refresh.blockers.monthly_cap_reached],
  ] as const)(
    "says why a %s refusal was not started",
    async (code, sentence) => {
      mocks.action.mockResolvedValue({ code, status: "error" });
      render(loaded(null));
      fireEvent.click(refreshButton());
      expect(await screen.findByText(sentence)).toBeVisible();
    },
  );

  it("disables the button while a request is on its way", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.action.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(loaded(null));
    fireEvent.click(refreshButton());
    expect(
      await screen.findByRole("button", { name: copy.refresh.pending }),
    ).toBeDisabled();
    await act(async () => {
      finish({ running: false, status: "success" });
    });
    expect(refreshButton()).toBeEnabled();
  });
});
