import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ action: vi.fn(), refresh: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-cycle-actions",
  () => ({
    startAutonomousSourcingCycleAction: (state: unknown, formData: FormData) =>
      mocks.action(state, formData),
  }),
);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import englishMessages from "../../../../messages/en.json";
import { advanceView } from "@/features/autonomous-sourcing/autonomous-sourcing-advance-test-fixtures";
import type { AutonomousSourcingCycleActionErrorCode } from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-action-state";
import type { AutonomousSourcingRoleView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCyclePanel } from "./autonomous-sourcing-cycle-panel";

const copy = englishMessages.Product.AutonomousSourcing.role;
const roleId = "00000000-0000-4000-8000-000000000201";
const baseView: AutonomousSourcingRoleView = Object.freeze({
  advance: advanceView(),
  companyName: "Alpha Co",
  cycle: null,
  enabled: true,
  personaMode: "per_company",
  roleId,
  roleTitle: "Staff Engineer",
  spend: Object.freeze({ monthUsd: 12.5, monthlyCapUsd: 500 }),
});
const withAdvance = (
  advance: Parameters<typeof advanceView>[0],
  rest: Partial<AutonomousSourcingRoleView> = {},
): AutonomousSourcingRoleView =>
  Object.freeze({ ...baseView, advance: advanceView(advance), ...rest });
const afterACycle = {
  latestCycle: Object.freeze({
    cycleNumber: 3,
    decided: 79,
    requiredPercent: 80,
    shown: 100,
  }),
} as const;
const withCycle = (
  cycle: Partial<NonNullable<AutonomousSourcingRoleView["cycle"]>>,
  rest: Partial<AutonomousSourcingRoleView> = {},
): AutonomousSourcingRoleView =>
  Object.freeze({
    ...baseView,
    cycle: Object.freeze({
      active: false,
      costUsd: 0.35,
      cycleNumber: 3,
      stateKey: "completed" as const,
      stopReason: null,
      ...cycle,
    }),
    ...rest,
  });

function postedFields(call: number): Record<string, string> {
  const formData = mocks.action.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

const startButton = () => screen.getByRole("button", { name: copy.start });
const runNowButton = () => screen.getByRole("button", { name: copy.runNow });

describe("AutonomousSourcingCyclePanel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.action.mockResolvedValue({ status: "success" });
  });

  it("says no cycle has run and shows the month's spend against the cap", () => {
    renderWithIntl(<AutonomousSourcingCyclePanel view={baseView} />);

    expect(
      screen.getByRole("heading", { level: 2, name: copy.cycle.heading }),
    ).toBeVisible();
    expect(screen.getByText(copy.cycle.none)).toBeVisible();
    expect(screen.getByText("This month: $12.50 of $500.00.")).toBeVisible();
    expect(screen.queryByText(/Cost of this cycle/u)).toBeNull();
    expect(startButton()).toBeEnabled();
  });

  it.each([
    ["queued", "Cycle 3 is queued."],
    [
      "planning",
      "Cycle 3 is building the company list and writing search personas.",
    ],
    ["searching", "Cycle 3 is searching for people at each company."],
    ["judging", "Cycle 3 is judging the profiles it found."],
    ["working", "Cycle 3 is in progress."],
    ["completed", "Cycle 3 finished."],
    ["failed", "Cycle 3 failed. Start a new cycle to try again."],
  ] as const)("reads a %s cycle and its cost", (stateKey, sentence) => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withCycle({
          active:
            stateKey === "queued" ||
            stateKey === "planning" ||
            stateKey === "searching" ||
            stateKey === "judging",
          stateKey,
        })}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(sentence);
    expect(screen.getByText("Cost of this cycle: $0.35")).toBeVisible();
  });

  it.each(
    Object.keys(copy.cycle.stopped) as (keyof typeof copy.cycle.stopped)[],
  )("explains a cycle that stopped early: %s", (stopReason) => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel view={withCycle({ stopReason })} />,
    );

    expect(screen.getByText(copy.cycle.stopped[stopReason])).toBeVisible();
  });

  it("says a cycle that ended before the persona step was switched on is not available and cost nothing", () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withCycle({
          costUsd: 0,
          stateKey: "completed",
          stopReason: "persona_prompt_unavailable",
        })}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Not available: the search persona step isn't switched on yet. Nothing was spent.",
    );
    expect(screen.getByText("Cost of this cycle: $0.00")).toBeVisible();
  });

  it("says a cycle that ended before the judging step was switched on is not available and cost nothing", () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withCycle({
          costUsd: 0,
          stateKey: "completed",
          stopReason: "judge_prompt_unavailable",
        })}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Not available: the judging step isn't switched on yet. Nothing was spent.",
    );
    expect(screen.getByText("Cost of this cycle: $0.00")).toBeVisible();
  });

  it.each(
    (Object.keys(copy.blockers) as (keyof typeof copy.blockers)[]).filter(
      (code) => code !== "too_few_decisions",
    ),
  )("disables Start cycle for %s and links the reason", (runNowBlocker) => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel view={withAdvance({ runNowBlocker })} />,
    );

    expect(startButton()).toBeDisabled();
    expect(startButton()).toHaveAccessibleDescription(
      copy.blockers[runNowBlocker],
    );
    fireEvent.click(startButton());
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("says how many more decisions Run next cycle now needs, and when the engine starts one itself", () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({
          ...afterACycle,
          decisionsSinceCycle: 7,
          runNowBlocker: "too_few_decisions",
          state: "waiting_for_decisions",
        })}
      />,
    );

    expect(runNowButton()).toBeDisabled();
    expect(runNowButton()).toHaveAccessibleDescription(
      "Decide 3 more results to run the next cycle now. It also starts by itself once 80% of the last cycle's results are decided.",
    );
    fireEvent.click(runNowButton());
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("says one more decision, in the singular, when one is missing", () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({
          ...afterACycle,
          decisionsSinceCycle: 9,
          runNowBlocker: "too_few_decisions",
          state: "waiting_for_decisions",
        })}
      />,
    );

    expect(runNowButton()).toHaveAccessibleDescription(
      expect.stringContaining("Decide 1 more result to run"),
    );
  });

  it("reads Start cycle until a cycle has run since the switch, then Run next cycle now", () => {
    const { unmount } = renderWithIntl(
      <AutonomousSourcingCyclePanel view={baseView} />,
    );
    expect(startButton()).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: copy.runNow }),
    ).not.toBeInTheDocument();
    unmount();

    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({
          ...afterACycle,
          decisionsSinceCycle: 12,
          state: "waiting_for_decisions",
        })}
      />,
    );
    expect(runNowButton()).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: copy.start }),
    ).not.toBeInTheDocument();
  });

  it("posts a request from Run next cycle now the same way as Start cycle", async () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({ ...afterACycle, decisionsSinceCycle: 12 })}
      />,
    );

    await act(async () => {
      fireEvent.click(runNowButton());
    });

    expect(Object.keys(postedFields(0)).sort()).toEqual([
      "idempotencyKey",
      "roleId",
    ]);
    expect(postedFields(0).roleId).toBe(roleId);
  });

  it.each([
    [
      "starting",
      "The next cycle starts at the next check, within five minutes.",
    ],
    [
      "waiting_for_cycle",
      "Waiting for the running cycle to finish before the next one.",
    ],
    [
      "waiting_for_target_list_build",
      "Waiting for the company list to finish building before the next cycle.",
    ],
    [
      "waiting_for_sourcing_run",
      "Waiting for a normal search on this Role to finish before the next cycle.",
    ],
    [
      "waiting_for_decisions",
      "Waiting for decisions: 79 of 100 results from cycle 3 are decided. The next cycle starts when 80% are.",
    ],
    [
      "waiting_for_learning",
      "Waiting for the agent to learn from your decisions before the next cycle.",
    ],
    [
      "company_brain_missing",
      "The client has no Company Brain yet, so the next cycle can't start.",
    ],
    [
      "client_stage_unknown",
      "The client's size and funding aren't known yet, so the next cycle can't start. Enter them on the client's Company page, or build the Company Brain again.",
    ],
    [
      "seniority_band_missing",
      "The approved Role Brain has no seniority band, so the next cycle can't start. Set one in the Seniority section of the Role Brain and approve it.",
    ],
  ] as const)("says what the engine waits for: %s", (state, sentence) => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({ ...afterACycle, state })}
      />,
    );

    expect(screen.getByText(sentence)).toBeVisible();
  });

  it("adds no waiting line for a pause, which the notice above says, or for a Role that is off", () => {
    const { unmount } = renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({
          pauseReason: "queue_full",
          runNowBlocker: "paused",
          state: "paused",
        })}
      />,
    );
    for (const sentence of Object.values(copy.advance)) {
      expect(screen.queryByText(sentence, { exact: false })).toBeNull();
    }
    unmount();

    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance(
          { runNowBlocker: "not_enabled", state: "not_enabled" },
          { enabled: false },
        )}
      />,
    );
    expect(screen.queryByText(copy.advance.starting)).toBeNull();
  });

  it("posts exactly the Role and a fresh idempotency key for each press", async () => {
    renderWithIntl(<AutonomousSourcingCyclePanel view={baseView} />);

    await act(async () => {
      fireEvent.click(startButton());
    });
    await act(async () => {
      fireEvent.click(startButton());
    });

    expect(mocks.action).toHaveBeenCalledTimes(2);
    expect(Object.keys(postedFields(0)).sort()).toEqual([
      "idempotencyKey",
      "roleId",
    ]);
    expect(postedFields(0).roleId).toBe(roleId);
    expect(postedFields(0).idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(postedFields(1).idempotencyKey).not.toBe(
      postedFields(0).idempotencyKey,
    );
  });

  it("shows pending while the request is in flight and confirms once it is accepted", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.action.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithIntl(<AutonomousSourcingCyclePanel view={baseView} />);

    await act(async () => {
      fireEvent.click(startButton());
    });
    expect(screen.getByRole("button", { name: copy.starting })).toBeDisabled();

    await act(async () => {
      finish({ status: "success" });
    });
    expect(await screen.findByText(copy.started)).toBeVisible();
    expect(startButton()).toBeEnabled();
  });

  it.each([
    ["invalid", copy.errors.invalid],
    ["not_found", copy.errors.not_found],
    ["state_conflict", copy.errors.state_conflict],
    ["unavailable", copy.errors.unavailable],
    ["cycle_active", copy.blockers.cycle_active],
    ["sourcing_search_active", copy.blockers.sourcing_search_active],
    ["monthly_cap_reached", copy.blockers.monthly_cap_reached],
    ["no_target_companies", copy.blockers.no_target_companies],
    ["not_enabled", copy.blockers.not_enabled],
    ["paused", copy.blockers.paused],
    ["role_inactive", copy.blockers.role_inactive],
    ["role_brain_not_approved", copy.blockers.role_brain_not_approved],
    ["company_brain_missing", copy.blockers.company_brain_missing],
    ["client_stage_unknown", copy.blockers.client_stage_unknown],
    ["seniority_band_missing", copy.blockers.seniority_band_missing],
    ["too_few_decisions", copy.errors.too_few_decisions],
    ["waiting_for_learning", copy.errors.waiting_for_learning],
  ] as const satisfies readonly (readonly [
    AutonomousSourcingCycleActionErrorCode,
    string,
  ])[])("shows a refusal after the page loaded: %s", async (code, message) => {
    mocks.action.mockResolvedValueOnce({ code, status: "error" });
    renderWithIntl(<AutonomousSourcingCyclePanel view={baseView} />);

    await act(async () => {
      fireEvent.click(startButton());
    });

    const shown = await screen.findByText(message);
    expect(shown).toBeVisible();
    expect(shown.closest("[aria-live='polite']")).not.toBeNull();
    expect(shown).toHaveClass("text-destructive");
  });

  it("starts with an empty live region, because the page already shows why Start cycle is disabled", () => {
    renderWithIntl(
      <AutonomousSourcingCyclePanel
        view={withAdvance({ runNowBlocker: "cycle_active" })}
      />,
    );
    const live = document.querySelector("[aria-live='polite']");
    expect(live).toBeEmptyDOMElement();
  });
});
