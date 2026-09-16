import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actionState: vi.fn(),
  confirm: vi.fn(),
  poolProbe: vi.fn(),
  preflight: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/roles/strategy/strategy-compatibility-actions", () => ({
  confirmStrategyCompatibilityAction: mocks.confirm,
}));

vi.mock("@/features/roles/strategy/strategy-indexed-preflight-actions", () => ({
  checkStrategyIndexedValuesAction: mocks.preflight,
}));

vi.mock("@/features/roles/strategy/strategy-pool-probe-actions", () => ({
  estimateStrategyPoolSizeAction: mocks.poolProbe,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useActionState: (
      action: unknown,
      initial: unknown,
    ): ReturnType<typeof actual.useActionState> => {
      const override = mocks.actionState(action, initial);
      return override === undefined
        ? actual.useActionState(
            action as Parameters<typeof actual.useActionState>[0],
            initial,
          )
        : override;
    },
  };
});

import { renderWithIntl } from "@/test/render-with-intl";

import type { StrategyExecutionPanelState } from "./strategy-execution-state";
import { StrategyExecutionPanel } from "./strategy-execution-panel";

const ids = Object.freeze({
  role: "11111111-1111-4111-8111-111111111111",
  idempotency: "22222222-2222-4222-8222-222222222222",
  version: "33333333-3333-4333-8333-333333333333",
});

const supportedState: StrategyExecutionPanelState = Object.freeze({
  compatibility: Object.freeze({ outcome: "not_required" }),
  locationRuleCoverage: null,
  readiness: Object.freeze({
    exactVersionId: ids.version,
    expectedMissingCandidateEvidence: Object.freeze([]),
    outcome: "supported",
  }),
  status: "ready",
});

const proposedRepairState: StrategyExecutionPanelState = Object.freeze({
  compatibility: Object.freeze({
    base: Object.freeze({
      expectedContentChecksum: "a".repeat(64),
      expectedCurrentVersionId: ids.version,
      expectedFiltersSchemaVersion: 1,
      expectedMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      expectedRootLockVersion: 7,
      roleId: ids.role,
    }),
    changes: Object.freeze([
      Object.freeze({
        after:
          "same current employment: title is VP Sales and description includes enterprise",
        before:
          "current title is VP Sales; current description includes enterprise",
        block: "filters",
      }),
    ]),
    outcome: "proposed",
    proposalChecksum: "b".repeat(64),
    warnings: Object.freeze([
      Object.freeze({
        code: "current_role_description_correlation_changed",
        filterIds: Object.freeze(["current_description"]),
      }),
    ]),
  }),
  locationRuleCoverage: null,
  readiness: Object.freeze({
    blockers: Object.freeze([
      Object.freeze({
        code: "strategy_requires_compatibility_review",
        field: "filters",
        filterId: null,
        path: "content.filters",
        requestedValue: null,
        suggestions: Object.freeze([]),
      }),
    ]),
    exactVersionId: ids.version,
    expectedMissingCandidateEvidence: Object.freeze([]),
    outcome: "repair_required",
  }),
  status: "ready",
});

describe("StrategyExecutionPanel", () => {
  beforeEach(() => {
    mocks.actionState.mockReset().mockReturnValue(undefined);
    mocks.confirm.mockReset();
    mocks.poolProbe.mockReset();
    mocks.refresh.mockReset();
  });

  it("renders supported exact-version readiness without a candidate estimate", () => {
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        state={supportedState}
      />,
    );

    const region = screen.getByRole("region", {
      name: "Crust execution readiness",
    });
    expect(region).toHaveTextContent("Supported");
    expect(region).not.toHaveTextContent(ids.version);
    expect(region).toHaveTextContent("does not estimate a candidate count");
    expect(region).not.toHaveTextContent(/estimated candidates/iu);
    expect(
      screen.queryByRole("button", { name: "Estimate pool size" }),
    ).not.toBeInTheDocument();
  });

  it("offers an explicit identifier-only pool-size estimate", () => {
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        roleId={ids.role}
        state={supportedState}
      />,
    );

    const estimate = screen.getByRole("button", {
      name: "Estimate pool size",
    });
    const form = estimate.closest("form");
    expect(
      Array.from(form?.querySelectorAll("input") ?? [], (item) => item.name)
        .filter(Boolean)
        .sort(),
    ).toEqual(["roleId", "strategyVersionId"]);
    expect(form?.querySelector('[name="strategyVersionId"]')).toHaveValue(
      ids.version,
    );
    expect(form).toHaveTextContent("up to 0.03 credits");
    expect(mocks.poolProbe).not.toHaveBeenCalled();
  });

  it.each([
    [60_001, "This pool is very broad", /More than 50,000 people match/u],
    [12, "This pool is very narrow", /Fewer than 50 people match/u],
  ] as const)(
    "announces a %i-person estimate with its boundary warning",
    (totalCount, title, description) => {
      mocks.actionState.mockImplementation((action: unknown) =>
        action === mocks.poolProbe
          ? [
              {
                outcome: "estimated",
                totalCount,
                observedAt: "2026-09-11T12:00:00.000Z",
                routes: [
                  {
                    routeId: null,
                    intent: null,
                    outcome: "estimated",
                    totalCount,
                    observedAt: "2026-09-11T12:00:00.000Z",
                  },
                ],
              },
              vi.fn(),
              false,
            ]
          : undefined,
      );
      renderWithIntl(
        <StrategyExecutionPanel
          idempotencyKey={ids.idempotency}
          roleId={ids.role}
          state={supportedState}
        />,
      );

      const form = screen
        .getByRole("button", { name: "Estimate pool size" })
        .closest("form");
      expect(within(form!).getByRole("status")).toHaveTextContent(
        /About .+ people match this Strategy\./u,
      );
      expect(within(form!).getByText(title)).toBeVisible();
      expect(within(form!).getByText(description)).toBeVisible();
    },
  );

  it("keeps a moderate estimate free of boundary warnings", () => {
    mocks.actionState.mockImplementation((action: unknown) =>
      action === mocks.poolProbe
        ? [
            {
              outcome: "estimated",
              totalCount: 4_210,
              observedAt: "2026-09-11T12:00:00.000Z",
              routes: [
                {
                  routeId: null,
                  intent: null,
                  outcome: "estimated",
                  totalCount: 4_210,
                  observedAt: "2026-09-11T12:00:00.000Z",
                },
              ],
            },
            vi.fn(),
            false,
          ]
        : undefined,
    );
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        roleId={ids.role}
        state={supportedState}
      />,
    );
    expect(screen.getByText(/About 4,210 people match/u)).toBeVisible();
    expect(screen.queryByText(/very broad|very narrow/u)).toBeNull();
  });

  it("names an unavailable estimate without inventing a count", () => {
    mocks.actionState.mockImplementation((action: unknown) =>
      action === mocks.poolProbe
        ? [
            {
              outcome: "unavailable",
              totalCount: null,
              observedAt: null,
              routes: [],
            },
            vi.fn(),
            false,
          ]
        : undefined,
    );
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        roleId={ids.role}
        state={supportedState}
      />,
    );
    expect(
      screen.getByText(
        "The pool size could not be estimated. The Strategy and any sourcing run are unchanged.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/people match/u)).toBeNull();
  });

  it("lists each named route's estimate and an overlapping upper-bound total", () => {
    mocks.actionState.mockImplementation((action: unknown) =>
      action === mocks.poolProbe
        ? [
            {
              outcome: "estimated",
              totalCount: 60_161,
              observedAt: "2026-09-11T12:00:00.000Z",
              routes: [
                {
                  routeId: "core_ic",
                  intent: "Core NYC ICs",
                  outcome: "estimated",
                  totalCount: 60_000,
                  observedAt: "2026-09-11T12:00:00.000Z",
                },
                {
                  routeId: "active_movers",
                  intent: "Active movers",
                  outcome: "estimated",
                  totalCount: 161,
                  observedAt: "2026-09-11T12:01:00.000Z",
                },
              ],
            },
            vi.fn(),
            false,
          ]
        : undefined,
    );
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        roleId={ids.role}
        state={supportedState}
      />,
    );
    const status = within(
      screen
        .getByRole("button", { name: "Estimate pool size" })
        .closest("form")!,
    ).getByRole("status");
    expect(status).toHaveTextContent("Pool size by route");
    expect(status).toHaveTextContent(
      "Route 1: Core NYC ICs — about 60,000 people",
    );
    expect(status).toHaveTextContent(
      "Very broad: more than 50,000 people match this route.",
    );
    expect(status).toHaveTextContent(
      "Route 2: Active movers — about 161 people",
    );
    expect(status).toHaveTextContent(
      "Up to 60,161 people across routes. Routes can overlap",
    );
    expect(screen.queryByText("This pool is very broad")).toBeNull();
  });

  it("keeps counted routes visible when another route could not be estimated", () => {
    mocks.actionState.mockImplementation((action: unknown) =>
      action === mocks.poolProbe
        ? [
            {
              outcome: "waiting",
              totalCount: null,
              observedAt: null,
              routes: [
                {
                  routeId: "core_ic",
                  intent: "Core NYC ICs",
                  outcome: "estimated",
                  totalCount: 2_400,
                  observedAt: "2026-09-11T12:00:00.000Z",
                },
                {
                  routeId: "active_movers",
                  intent: "Active movers",
                  outcome: "waiting",
                  totalCount: null,
                  observedAt: null,
                },
              ],
            },
            vi.fn(),
            false,
          ]
        : undefined,
    );
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        roleId={ids.role}
        state={supportedState}
      />,
    );
    expect(
      screen.getByText("Route 2: Active movers — not estimated"),
    ).toBeVisible();
    expect(
      screen.getByText(
        "The provider rate limit is occupied. Try again shortly.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/across routes/u)).toBeNull();
  });

  it("shows exact indexed values without issuing a request while typing", () => {
    const state: StrategyExecutionPanelState = Object.freeze({
      compatibility: Object.freeze({ outcome: "not_required" }),
      locationRuleCoverage: null,
      readiness: Object.freeze({
        checks: Object.freeze([
          Object.freeze({
            field: "current_title",
            filterId: "current_titles",
            requestedValue: "Revenue leader",
            status: "unverified",
            suggestions: Object.freeze([]),
          }),
        ]),
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: Object.freeze([]),
        outcome: "value_check_required",
      }),
      status: "ready",
    });
    renderWithIntl(
      <StrategyExecutionPanel
        roleId={ids.role}
        idempotencyKey={ids.idempotency}
        state={state}
      />,
    );

    expect(screen.getByText("Value check needed")).toBeInTheDocument();
    const preflight = screen.getByRole("button", {
      name: "Check indexed values",
    });
    const preflightForm = preflight.closest("form");
    expect(
      Array.from(
        preflightForm?.querySelectorAll("input") ?? [],
        (item) => item.name,
      ).sort(),
    ).toEqual(["roleId", "strategyVersionId"]);
    expect(
      preflightForm?.querySelector('[name="strategyVersionId"]'),
    ).toHaveValue(ids.version);
    expect(mocks.preflight).not.toHaveBeenCalled();

    expect(screen.getByText("Value to check: Revenue leader")).toBeVisible();
    expect(screen.queryByText(/current_title|current_titles/u)).toBeNull();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  describe("indexed value check progress", () => {
    const valueCheckState: StrategyExecutionPanelState = Object.freeze({
      compatibility: Object.freeze({ outcome: "not_required" }),
      locationRuleCoverage: null,
      readiness: Object.freeze({
        checks: Object.freeze([
          Object.freeze({
            field: "person_region",
            filterId: "regions",
            requestedValue: "Connecticut",
            status: "unverified",
            suggestions: Object.freeze([]),
          }),
        ]),
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: Object.freeze([]),
        outcome: "value_check_required",
      }),
      status: "ready",
    });

    function renderWithPreflight(result: unknown, pending = false) {
      mocks.actionState.mockImplementation((action: unknown) =>
        action === mocks.preflight
          ? [result, mocks.preflight, pending]
          : undefined,
      );
      renderWithIntl(
        <StrategyExecutionPanel
          roleId={ids.role}
          idempotencyKey={ids.idempotency}
          state={valueCheckState}
        />,
      );
      const button = screen.getByRole("button", {
        name: pending ? "Checking indexed values…" : "Check indexed values",
      });
      const form = button.closest("form");
      if (form === null) throw new Error("The value check form is missing.");
      return { button, form: within(form) };
    }

    it("says how many values remain and how long the provider pause is", () => {
      const { form } = renderWithPreflight({
        outcome: "waiting",
        checkedCount: 3,
        remainingCount: 2,
        retryAfterSeconds: 60,
      });
      const status = form.getByRole("status");
      expect(status).toHaveTextContent(
        "Checked 3 values; 2 still need a check.",
      );
      expect(status).toHaveTextContent("60-second pause");
      expect(status).toHaveTextContent("finished values are kept");
    });

    it("says how many values remain after a full batch of checks", () => {
      const { form } = renderWithPreflight({
        outcome: "checked",
        checkedCount: 5,
        remainingCount: 1,
        retryAfterSeconds: null,
      });
      expect(form.getByRole("status")).toHaveTextContent(
        "Checked 5 values. 1 still needs a check.",
      );
    });

    it("keeps the generic message when a cooldown carries no progress", () => {
      const { form } = renderWithPreflight({
        outcome: "waiting",
        checkedCount: 0,
        remainingCount: null,
        retryAfterSeconds: null,
      });
      expect(form.getByRole("status")).toHaveTextContent(
        "The provider rate limit is occupied.",
      );
    });

    it("explains a possible pause while the check is running", () => {
      const { button, form } = renderWithPreflight(null, true);
      expect(button).toBeDisabled();
      expect(
        form.getByText(/waits for up to about two and a half minutes/u),
      ).toBeVisible();
      expect(form.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("renders account blockers and missing-evidence fields separately", () => {
    const state: StrategyExecutionPanelState = Object.freeze({
      compatibility: Object.freeze({ outcome: "not_required" }),
      locationRuleCoverage: null,
      readiness: Object.freeze({
        blockers: Object.freeze([
          Object.freeze({
            code: "account_stale",
            field: null,
            filterId: null,
            path: null,
            requestedValue: null,
            suggestions: Object.freeze([]),
          }),
        ]),
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: Object.freeze([
          "experience.employment_details.current",
        ]),
        outcome: "account_unavailable",
      }),
      status: "ready",
    });
    renderWithIntl(
      <StrategyExecutionPanel idempotencyKey={ids.idempotency} state={state} />,
    );

    expect(screen.getByText("Account unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("Crust Search capability evidence is stale."),
    ).toBeVisible();
    expect(screen.getByText("Candidate evidence may be missing")).toBeVisible();
    expect(
      screen.getByText(
        "1 profile detail is not currently confirmed. Missing information stays unknown; it is not evidence that a candidate lacks the qualification.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("experience.employment_details.current"),
    ).toBeNull();
  });

  it("labels a Filters V2 base upgrade without a correlation warning", () => {
    const state: StrategyExecutionPanelState = Object.freeze({
      compatibility: Object.freeze({
        base: Object.freeze({
          expectedContentChecksum: "a".repeat(64),
          expectedCurrentVersionId: ids.version,
          expectedFiltersSchemaVersion: 2,
          expectedMappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v2",
          expectedRootLockVersion: 7,
          roleId: ids.role,
        }),
        changes: Object.freeze([
          Object.freeze({
            after: "Targeting: (headline includes platform engineer)",
            before: "Targeting: (headline includes platform engineer)",
            block: "filters",
          }),
        ]),
        outcome: "proposed",
        proposalChecksum: "b".repeat(64),
        warnings: Object.freeze([]),
      }),
      locationRuleCoverage: null,
      readiness: Object.freeze({
        blockers: Object.freeze([
          Object.freeze({
            code: "strategy_requires_compatibility_review",
            field: "filters",
            filterId: null,
            path: "content.filters",
            requestedValue: null,
            suggestions: Object.freeze([]),
          }),
        ]),
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: Object.freeze([]),
        outcome: "repair_required",
      }),
      status: "ready",
    });
    renderWithIntl(
      <StrategyExecutionPanel idempotencyKey={ids.idempotency} state={state} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Review compatibility repair" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Review Filters V3 compatibility repair",
    });
    expect(dialog).toHaveTextContent("Current version · Filters V2");
    expect(dialog).toHaveTextContent("Proposed version · Filters V3");
    expect(dialog).toHaveTextContent(
      "This is a schema-only upgrade; the planner found no correlation warning.",
    );
    expect(
      dialog.querySelector('input[name="expectedFiltersSchemaVersion"]'),
    ).toHaveValue("2");
  });

  it("reviews a visible repair while the form remains identifier-only", () => {
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        state={proposedRepairState}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Review compatibility repair" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Review Filters V3 compatibility repair",
    });
    expect(dialog).toHaveTextContent("current title is VP Sales");
    expect(dialog).toHaveTextContent("same current employment");
    expect(dialog).toHaveTextContent("1 filter condition is affected");
    expect(dialog).not.toHaveTextContent("current_description");
    expect(dialog).toHaveTextContent("Current version · Filters V1");
    expect(dialog).toHaveTextContent("Proposed version · Filters V3");

    const form = dialog.querySelector("form");
    expect(form).not.toBeNull();
    const names = Array.from(
      form?.querySelectorAll<HTMLInputElement>("input") ?? [],
      (input) => input.name,
    ).filter(Boolean);
    expect(names.sort()).toEqual(
      [
        "expectedContentChecksum",
        "expectedCurrentVersionId",
        "expectedFiltersSchemaVersion",
        "expectedMappingContractId",
        "expectedRootLockVersion",
        "idempotencyKey",
        "proposalChecksum",
        "reason",
        "roleId",
      ].sort(),
    );
    expect(names).not.toContain("afterState");
    expect(names).not.toContain("content");
    expect(names).not.toContain("editSnapshot");

    const submit = within(dialog).getByRole("button", {
      name: "Append repaired version",
    });
    expect(submit).toBeDisabled();
    fireEvent.change(
      within(dialog).getByLabelText("Reason for this compatibility repair"),
      { target: { value: "Correlate current-role evidence" } },
    );
    fireEvent.click(
      within(dialog).getByLabelText(
        "I reviewed the correlation warning and acknowledge the changed meaning.",
      ),
    );
    expect(submit).toBeEnabled();
    expect(form?.querySelector('[name="warningAcknowledged"]')).toHaveValue(
      "true",
    );
  });

  it("refreshes after a confirmed repair because its action does not revalidate the route", async () => {
    mocks.confirm.mockResolvedValue({
      outcome: "created",
      status: "success",
      versionId: ids.version,
      versionNumber: 2,
    });
    renderWithIntl(
      <StrategyExecutionPanel
        idempotencyKey={ids.idempotency}
        state={proposedRepairState}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Review compatibility repair" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Review Filters V3 compatibility repair",
    });
    fireEvent.change(
      within(dialog).getByLabelText("Reason for this compatibility repair"),
      { target: { value: "Correlate current-role evidence" } },
    );
    fireEvent.click(
      within(dialog).getByLabelText(
        "I reviewed the correlation warning and acknowledge the changed meaning.",
      ),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Append repaired version" }),
    );

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.confirm).toHaveBeenCalledOnce();
  });

  it("names manual-repair blockers without exposing internal paths", () => {
    const state: StrategyExecutionPanelState = Object.freeze({
      compatibility: Object.freeze({
        blockers: Object.freeze([
          Object.freeze({
            code: "manual_correlation_repair_required",
            path: "content.filters.root.children.2",
          }),
        ]),
        outcome: "manual_repair_required",
      }),
      locationRuleCoverage: null,
      readiness: Object.freeze({
        blockers: Object.freeze([]),
        exactVersionId: ids.version,
        expectedMissingCandidateEvidence: Object.freeze([]),
        outcome: "repair_required",
      }),
      status: "ready",
    });
    renderWithIntl(
      <StrategyExecutionPanel idempotencyKey={ids.idempotency} state={state} />,
    );

    expect(
      screen.getByText(
        /Current-employment correlation needs a Member decision/iu,
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/content\.filters\.root\.children\.2/u),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Review compatibility repair" }),
    ).not.toBeInTheDocument();
  });
});
