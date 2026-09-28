import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { SourcingActionState } from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const removeSourcingStrategyFilterAction = vi.fn<
  (
    previous: SourcingActionState,
    formData: FormData,
  ) => Promise<SourcingActionState>
>(async () => ({ status: "idle" }));

const saveSourcingDefinitionAction = vi.fn<
  (
    previous: SourcingActionState,
    formData: FormData,
  ) => Promise<SourcingActionState>
>(async () => ({ status: "idle" }));

vi.mock("@/features/roles/sourcing-actions", () => ({
  removeSourcingStrategyFilterAction: (
    previous: SourcingActionState,
    formData: FormData,
  ) => removeSourcingStrategyFilterAction(previous, formData),
  saveSourcingDefinitionAction: (
    previous: SourcingActionState,
    formData: FormData,
  ) => saveSourcingDefinitionAction(previous, formData),
}));

import { SourcingChecklist } from "./sourcing-checklist";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const view: SourcingWorkspaceView = Object.freeze({
  approval: Object.freeze({ kind: "not_approved" as const }),
  approveBlockedReason: null,
  brainApproved: true,
  checklistDefinitions: Object.freeze([]),
  checklistRequirements: Object.freeze([
    Object.freeze({
      id: "worked-at-ramp",
      label: "Worked at Ramp",
      origin: "agent" as const,
      rule: Object.freeze({
        kind: "employer" as const,
        quantifier: "any" as const,
        companyIds: Object.freeze([1]),
        values: Object.freeze(["Ramp"]),
      }),
      allowanceMinMonths: null,
      allowanceMaxMonths: null,
      allowanceUnit: "months" as const,
    }),
    Object.freeze({
      id: "tenure-in-role",
      label: "12-24 months in current role",
      origin: "assumed" as const,
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: 12,
        max: 24,
      }),
      allowanceMinMonths: 3,
      allowanceMaxMonths: 12,
      allowanceUnit: "months" as const,
    }),
  ]),
  currentVersionId: versionId,
  isChecklist: true,
  filterGroups: Object.freeze([
    Object.freeze({
      chips: Object.freeze([
        Object.freeze({
          derived: false,
          displayGroup: "currentTitle" as const,
          field: "current_title" as const,
          format: "value" as const,
          key: "current_title|include|Account Executive",
          max: null,
          min: null,
          mode: "include" as const,
          origin: null,
          radiusKm: null,
          value: "Account Executive",
        }),
      ]),
      group: "currentTitle" as const,
    }),
  ]),
  hasActiveTurn: false,
  hasStrategy: true,
  latestEstimate: null,
  latestRun: null,
  lockVersion: "1",
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      key: "signal|promoted_into_current_role",
      kind: "signal" as const,
      max: null,
      min: null,
      needsDetails: false,
      signal: "promoted_into_current_role" as const,
      text: null,
      values: null,
      weight: "medium" as const,
    }),
  ]),
  roleId,
  runActive: false,
  runBlockedReason: "not_approved" as const,
  sort: "stable" as const,
  turns: Object.freeze([]),
  undoBlockedReason: null,
  versionMeta: Object.freeze({
    createdAt: "2026-09-17T00:00:00.000Z",
    createdByName: "Sam Whitfield",
    source: "human_edit" as const,
    versionNumber: 2,
  }),
});

describe("SourcingChecklist", () => {
  it("renders the three always-visible sections from server-computed data", () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    expect(screen.getByText("Search pool")).toBeInTheDocument();
    expect(screen.getByText("Account Executive")).toBeInTheDocument();
    expect(screen.getByText("Requirements")).toBeInTheDocument();
    expect(screen.getByText("Worked at Ramp")).toBeInTheDocument();
    expect(screen.getByText("worked at Ramp")).toBeInTheDocument();
    expect(
      screen.getByText("12-24 months in current role"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("12–24 months in the current role (-3/+12 mo)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Preferences")).toBeInTheDocument();
    expect(screen.getByText("Promoted into current role")).toBeInTheDocument();
  });

  it("names each requirement's origin, but only for assumed/chosen", () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    expect(screen.getByText("Assumed")).toBeInTheDocument();
    // "agent" (the default, unflagged origin) shows no badge at all.
    expect(screen.queryByText("You chose")).toBeNull();
  });

  it("names an assumed pool chip's own origin (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          filterGroups: Object.freeze([
            Object.freeze({
              chips: Object.freeze([
                Object.freeze({
                  derived: false,
                  displayGroup: "currentTitle" as const,
                  field: "current_title" as const,
                  format: "value" as const,
                  key: "current_title|include|Account Executive",
                  max: null,
                  min: null,
                  mode: "include" as const,
                  origin: "assumed" as const,
                  radiusKm: null,
                  value: "Account Executive",
                }),
              ]),
              group: "currentTitle" as const,
            }),
          ]),
        }}
      />,
    );
    expect(screen.getByText("Account Executive")).toBeInTheDocument();
    // The base `view` fixture's own "assumed" requirement already renders
    // one "Assumed" badge; this asserts the pool chip renders a second.
    expect(screen.getAllByText("Assumed")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Remove Account Executive" }),
    ).toBeInTheDocument();
  });

  it("names a chosen pool chip's own origin (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          filterGroups: Object.freeze([
            Object.freeze({
              chips: Object.freeze([
                Object.freeze({
                  derived: false,
                  displayGroup: "currentTitle" as const,
                  field: "current_title" as const,
                  format: "value" as const,
                  key: "current_title|include|Account Executive",
                  max: null,
                  min: null,
                  mode: "include" as const,
                  origin: "chosen" as const,
                  radiusKm: null,
                  value: "Account Executive",
                }),
              ]),
              group: "currentTitle" as const,
            }),
          ]),
        }}
      />,
    );
    expect(screen.getByText("You chose")).toBeInTheDocument();
  });

  it("shows a derived pool chip's Safe narrowing badge, computed text, and no remove control (S4, PRO-304)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-27T00:00:00.000Z"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          filterGroups: Object.freeze([
            Object.freeze({
              chips: Object.freeze([
                Object.freeze({
                  derived: true,
                  displayGroup: "experience" as const,
                  field: "current_role_tenure_months" as const,
                  format: "months" as const,
                  key: "current_role_tenure_months|include|",
                  max: 60,
                  min: null,
                  mode: "include" as const,
                  origin: null,
                  radiusKm: null,
                  value: null,
                }),
              ]),
              group: "experience" as const,
            }),
          ]),
        }}
      />,
    );
    expect(
      screen.getByText("Current role started after Sep 2021"),
    ).toBeInTheDocument();
    expect(screen.getByText("Safe narrowing")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Remove Current role started after Sep 2021",
      }),
    ).toBeNull();
  });

  it("shows a min-only derived pool chip's before-date text (S4, PRO-304)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-27T00:00:00.000Z"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          filterGroups: Object.freeze([
            Object.freeze({
              chips: Object.freeze([
                Object.freeze({
                  derived: true,
                  displayGroup: "experience" as const,
                  field: "current_role_tenure_months" as const,
                  format: "months" as const,
                  key: "current_role_tenure_months|include|",
                  max: null,
                  min: 6,
                  mode: "include" as const,
                  origin: null,
                  radiusKm: null,
                  value: null,
                }),
              ]),
              group: "experience" as const,
            }),
          ]),
        }}
      />,
    );
    expect(
      screen.getByText("Current role started before Mar 2026"),
    ).toBeInTheDocument();
  });

  it("posts a requirement chip key when its remove button is pressed", async () => {
    removeSourcingStrategyFilterAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove requirement: Worked at Ramp",
      }),
    );
    await waitFor(() =>
      expect(removeSourcingStrategyFilterAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = removeSourcingStrategyFilterAction.mock.calls[0]!;
    expect(formData.get("chipKey")).toBe("requirement|worked-at-ramp");
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("currentVersionId")).toBe(versionId);
    expect(formData.get("lockVersion")).toBe("1");
  });

  it("posts a preference chip key when its remove button is pressed", async () => {
    removeSourcingStrategyFilterAction.mockResolvedValueOnce({
      status: "idle",
    });
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove preference: Promoted into current role",
      }),
    );
    await waitFor(() =>
      expect(removeSourcingStrategyFilterAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = removeSourcingStrategyFilterAction.mock.calls[0]!;
    expect(formData.get("chipKey")).toBe(
      "preference|signal|promoted_into_current_role",
    );
  });

  it("withholds every remove control on an archived Role", () => {
    renderWithIntl(<SourcingChecklist archived view={view} />);
    expect(
      screen.queryByRole("button", {
        name: "Remove requirement: Worked at Ramp",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove Account Executive" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "This Role is archived, so its strategy cannot be edited.",
      ),
    ).toBeInTheDocument();
  });

  it("shows empty states for a checklist version with no requirements or preferences", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{ ...view, checklistRequirements: [], ranking: [] }}
      />,
    );
    expect(screen.getByText("No requirements yet.")).toBeInTheDocument();
    expect(screen.getByText("No preferences yet.")).toBeInTheDocument();
  });

  it("shows each requirement's own pass count from the run pinned to this exact version", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: null,
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 0,
            creditCapMilli: 30000,
            creditsKnown: true,
            creditsUsedMilli: 1500,
            failureCode: null,
            hiddenCount: 1,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 3,
            nearMissCount: 1,
            netNewCount: 0,
            pageCount: 1,
            poolTotalCount: 100,
            requestedMatchCount: 50,
            requirementPassCounts: Object.freeze([
              Object.freeze({ id: "worked-at-ramp", passedCount: 4 }),
              Object.freeze({ id: "tenure-in-role", passedCount: 0 }),
            ]),
            returnedCount: 0,
            runNumber: 1,
            scannedCount: 100,
            status: "running" as const,
            stopReason: null,
            strategyVersionId: versionId,
          }),
        }}
      />,
    );
    expect(screen.getByText("4 scanned so far passed")).toBeInTheDocument();
    expect(screen.getByText("0 scanned so far passed")).toBeInTheDocument();
  });

  it("hides pass counts once the run's pinned version is no longer current", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          latestRun: Object.freeze({
            batchSize: 100,
            completedAt: null,
            createdAt: "2026-09-26T09:05:00.000Z",
            companyCreditsUsedMilli: 0,
            creditCapMilli: 30000,
            creditsKnown: true,
            creditsUsedMilli: 1500,
            failureCode: null,
            hiddenCount: 1,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 3,
            nearMissCount: 1,
            netNewCount: 0,
            pageCount: 1,
            poolTotalCount: 100,
            requestedMatchCount: 50,
            requirementPassCounts: Object.freeze([
              Object.freeze({ id: "worked-at-ramp", passedCount: 4 }),
            ]),
            returnedCount: 0,
            runNumber: 1,
            scannedCount: 100,
            status: "running" as const,
            stopReason: null,
            strategyVersionId: "99999999-9999-4999-8999-999999999999",
          }),
        }}
      />,
    );
    expect(screen.queryByText(/scanned so far passed/)).not.toBeInTheDocument();
  });

  // PRO-302 S3 follow-up: `DefinitionRow` used to close its own edit form the
  // instant a save succeeded, and its success alert lived only inside that
  // form -- so a real save's confirmation could never actually commit to the
  // DOM before React discarded it, and a person editing a definition never
  // saw it saved. The alert now renders in the collapsed view too.
  it("shows the saved definition's alert and its new value together once editing collapses", async () => {
    saveSourcingDefinitionAction.mockResolvedValueOnce({
      lockVersion: "2",
      status: "success",
      versionId: "33333333-3333-4333-8333-333333333333",
      versionNumber: 2,
    });
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          checklistDefinitions: Object.freeze([
            Object.freeze({
              id: "high-growth",
              name: "High-growth company",
              predicate: Object.freeze({
                notAcquired: false,
                notPublic: false,
                foundedAfter: null,
                minTotalRaisedUsd: 0,
                minHeadcountGrowthPctPerYear: 20,
                measured: "while_there" as const,
              }),
              usedByCount: 1,
            }),
          ]),
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit definition: High-growth company",
      }),
    );
    fireEvent.change(screen.getByLabelText("Minimum headcount growth (%/yr)"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // The form closes on success (the component's own choice), which used to
    // discard the alert in the same render -- it must now survive into the
    // collapsed view instead of disappearing with the form.
    await waitFor(() => {
      expect(
        screen.queryByLabelText("Minimum headcount growth (%/yr)"),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/Version 2 saved/u);
  });
});
