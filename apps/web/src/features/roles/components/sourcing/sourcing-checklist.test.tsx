import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type {
  SourcingActionState,
  SourcingChecklistTuningActionState,
} from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const removeSourcingStrategyFilterAction = vi.fn<
  (
    previous: SourcingActionState,
    formData: FormData,
  ) => Promise<SourcingActionState>
>(async () => ({ status: "idle" }));

const saveSourcingChecklistTuningAction = vi.fn<
  (
    previous: SourcingChecklistTuningActionState,
    formData: FormData,
  ) => Promise<SourcingChecklistTuningActionState>
>(async () => ({ status: "idle" }));

vi.mock("@/features/roles/sourcing-actions", () => ({
  removeSourcingStrategyFilterAction: (
    previous: SourcingActionState,
    formData: FormData,
  ) => removeSourcingStrategyFilterAction(previous, formData),
  saveSourcingChecklistTuningAction: (
    previous: SourcingChecklistTuningActionState,
    formData: FormData,
  ) => saveSourcingChecklistTuningAction(previous, formData),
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

  describe("judgement criteria (S6, PRO-305)", () => {
    const judgedView: SourcingWorkspaceView = Object.freeze({
      ...view,
      checklistRequirements: Object.freeze([
        ...view.checklistRequirements,
        Object.freeze({
          id: "payments-infra",
          label: "Has worked on payments infrastructure",
          origin: "agent" as const,
          rule: Object.freeze({
            kind: "judgement" as const,
            text: "has worked on payments infrastructure",
          }),
          allowanceMinMonths: null,
          allowanceMaxMonths: null,
          allowanceUnit: "none" as const,
        }),
      ]),
      ranking: Object.freeze([
        ...view.ranking,
        Object.freeze({
          companyIds: null,
          key: "judgement|mentors other engineers",
          kind: "judgement" as const,
          max: null,
          min: null,
          needsDetails: false,
          signal: null,
          text: "mentors other engineers",
          values: null,
          weight: "low" as const,
        }),
      ]),
    });

    it("labels a judgement requirement AI-judged with no allowance stepper", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={judgedView} />);
      const row = screen
        .getByText("Has worked on payments infrastructure")
        .closest("li");
      expect(row).not.toBeNull();
      const scoped = within(row as HTMLElement);
      expect(scoped.getByText("AI-judged")).toBeInTheDocument();
      expect(
        scoped.getByText(
          "judged from the profile: has worked on payments infrastructure",
        ),
      ).toBeInTheDocument();
      expect(
        scoped.getByText(
          "Checked by AI only for people who pass everything else.",
        ),
      ).toBeInTheDocument();
      // No allowance editor at all for a judgement requirement.
      expect(scoped.queryByLabelText("Min (mo)")).toBeNull();
      expect(
        scoped.queryByRole("button", { name: /Save allowance/u }),
      ).toBeNull();
      // Removal still works through the shared chip form.
      expect(
        scoped.getByRole("button", {
          name: "Remove requirement: Has worked on payments infrastructure",
        }),
      ).toHaveAttribute("value", "requirement|payments-infra");
    });

    it("keeps the allowance stepper on a code requirement beside a judgement one", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={judgedView} />);
      const codeRow = screen
        .getByText("12-24 months in current role")
        .closest("li") as HTMLElement;
      expect(
        within(codeRow).getByRole("button", { name: /Save allowance/u }),
      ).toBeInTheDocument();
      expect(within(codeRow).queryByText("AI-judged")).toBeNull();
    });

    it("labels a judgement preference AI-judged and keeps its weight control", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={judgedView} />);
      const row = screen.getByText("mentors other engineers").closest("li");
      expect(row).not.toBeNull();
      const scoped = within(row as HTMLElement);
      expect(scoped.getByText("AI-judged")).toBeInTheDocument();
      expect(
        scoped.getByRole("button", {
          name: "Save weight: mentors other engineers",
        }),
      ).toBeInTheDocument();
      expect(
        scoped.getByRole("button", {
          name: "Remove preference: mentors other engineers",
        }),
      ).toHaveAttribute(
        "value",
        "preference|judgement|mentors other engineers",
      );
      // A signal preference beside it carries no such label.
      const signalRow = screen
        .getByText("Promoted into current role")
        .closest("li") as HTMLElement;
      expect(within(signalRow).queryByText("AI-judged")).toBeNull();
    });
  });

  describe("age, graduation and gender requirements (PRO-308)", () => {
    const stubView: SourcingWorkspaceView = Object.freeze({
      ...view,
      checklistRequirements: Object.freeze([
        Object.freeze({
          id: "years",
          label: "Experienced",
          origin: "agent" as const,
          rule: Object.freeze({
            kind: "years_of_experience" as const,
            min: 5,
            max: 10,
          }),
          allowanceMinMonths: 2,
          allowanceMaxMonths: 2,
          allowanceUnit: "years" as const,
        }),
        Object.freeze({
          id: "age",
          label: "Of an age",
          origin: "agent" as const,
          rule: Object.freeze({
            kind: "estimated_age" as const,
            min: 25,
            max: 35,
          }),
          allowanceMinMonths: null,
          allowanceMaxMonths: null,
          allowanceUnit: "years" as const,
        }),
        Object.freeze({
          id: "grad",
          label: "Recent graduate",
          origin: "agent" as const,
          rule: Object.freeze({
            kind: "years_since_graduation" as const,
            min: null,
            max: 8,
          }),
          allowanceMinMonths: null,
          allowanceMaxMonths: null,
          allowanceUnit: "years" as const,
        }),
        Object.freeze({
          id: "gender",
          label: "A woman",
          origin: "agent" as const,
          rule: Object.freeze({
            kind: "inferred_gender" as const,
            value: "female" as const,
          }),
          allowanceMinMonths: null,
          allowanceMaxMonths: null,
          allowanceUnit: "none" as const,
        }),
      ]),
    });

    it("renders a years allowance and a plain description for each new kind", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={stubView} />);
      expect(
        screen.getByText(/years of experience.*±2 yr/u),
      ).toBeInTheDocument();
      expect(
        screen.getByText("25–35 years old (estimated)"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("at most 8 years since graduating"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("inferred gender from the name: female"),
      ).toBeInTheDocument();
    });

    it("offers no allowance editor on the gender requirement", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={stubView} />);
      const row = screen.getByText("A woman").closest("li") as HTMLElement;
      expect(
        within(row).queryByRole("button", { name: /Save allowance/u }),
      ).toBeNull();
    });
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

  it("shows a derived experience chip's text, Safe narrowing badge and no remove control (T5, PRO-312)", () => {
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
                  field: "years_of_experience" as const,
                  format: "range" as const,
                  key: "years_of_experience|include|",
                  max: 9,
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
      screen.getByText("Up to 9 years of experience, or none recorded"),
    ).toBeInTheDocument();
    expect(screen.getByText("Safe narrowing")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove Up to 9 years/u }),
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
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 3,
            nearMissCount: 1,
            netNewCount: 0,
            pageCount: 1,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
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
            pendingJudgementCount: 0,
            id: "44444444-4444-4444-8444-444444444444",
            matchCount: 3,
            nearMissCount: 1,
            netNewCount: 0,
            pageCount: 1,
            lineageKind: null,
            parentRunId: null,
            lineageScanPoolAsOfDate: null,
            lineageScanVersionId: "22222222-2222-4222-8222-222222222222",
            resultMatchCount: 0,
            resultNearMissCount: 0,
            recheckedCount: null,
            notRecheckedCount: null,
            findMore: Object.freeze({
              available: false,
              reason: "not_completed" as const,
            }),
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
    saveSourcingChecklistTuningAction.mockResolvedValueOnce({
      lockVersion: "2",
      rescoreTriggered: false,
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
                fundingStages: null,
                minHeadcount: null,
                maxHeadcount: null,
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

  // S5a (PRO-303): the inline allowance stepper (months unit).
  it("saves an incremented allowance and names a rescore in the feedback", async () => {
    saveSourcingChecklistTuningAction.mockResolvedValueOnce({
      lockVersion: "2",
      rescoreTriggered: true,
      status: "success",
      versionId: "55555555-5555-4555-8555-555555555555",
      versionNumber: 3,
    });
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const row = screen.getByText("12-24 months in current role").closest("li")!;
    const saveButton = within(row).getByRole("button", {
      name: "Save allowance: 12-24 months in current role",
    });
    expect(saveButton).toBeDisabled();

    fireEvent.click(
      within(row).getAllByRole("button", { name: "Increase" })[0]!,
    );
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
    expect(formData.get("kind")).toBe("allowance");
    expect(formData.get("requirementId")).toBe("tenure-in-role");
    expect(formData.get("allowanceMin")).toBe("4");
    expect(formData.get("allowanceMax")).toBe("12");
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("currentVersionId")).toBe(versionId);
    expect(formData.get("lockVersion")).toBe("1");

    expect(
      await within(row).findByText(
        "Version 3 saved · re-checking scanned people.",
      ),
    ).toBeInTheDocument();
  });

  // A definition-referencing requirement's allowance is "points" (growth
  // tolerance), which posts no `allowanceMax` -- the schema refuses a
  // non-null max on that kind of requirement.
  it("edits only the min side of a points-unit allowance", async () => {
    saveSourcingChecklistTuningAction.mockResolvedValueOnce({
      lockVersion: "2",
      rescoreTriggered: false,
      status: "success",
      versionId: "55555555-5555-4555-8555-555555555555",
      versionNumber: 3,
    });
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        view={{
          ...view,
          checklistRequirements: Object.freeze([
            Object.freeze({
              id: "high-growth-employer",
              label: "Worked at a high-growth company",
              origin: "agent" as const,
              rule: Object.freeze({
                kind: "employer_definition" as const,
                quantifier: "any" as const,
                definitionId: "high-growth",
                minMonths: null,
              }),
              allowanceMinMonths: 10,
              allowanceMaxMonths: null,
              allowanceUnit: "points" as const,
            }),
          ]),
        }}
      />,
    );
    const row = screen
      .getByText("Worked at a high-growth company")
      .closest("li")!;
    expect(within(row).queryByText("Max (mo)")).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Increase" }));
    fireEvent.click(
      within(row).getByRole("button", {
        name: "Save allowance: Worked at a high-growth company",
      }),
    );
    await waitFor(() =>
      expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
    expect(formData.get("allowanceMin")).toBe("11");
    expect(formData.get("allowanceMax")).toBe("");
  });

  // S5a (PRO-303): the inline preference weight `Select` plus Save.
  it("saves a changed preference weight", async () => {
    saveSourcingChecklistTuningAction.mockResolvedValueOnce({
      lockVersion: "2",
      rescoreTriggered: false,
      status: "success",
      versionId: "55555555-5555-4555-8555-555555555555",
      versionNumber: 3,
    });
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const row = screen.getByText("Promoted into current role").closest("li")!;
    const saveButton = within(row).getByRole("button", {
      name: "Save weight: Promoted into current role",
    });
    expect(saveButton).toBeDisabled();

    const trigger = within(row).getByRole("combobox");
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });
    const option = await screen.findByRole("option", { name: "High" });
    await act(async () => {
      option.focus();
      fireEvent.keyDown(option, { key: "Enter" });
    });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
    expect(formData.get("kind")).toBe("weight");
    expect(formData.get("criterionKey")).toBe(
      "signal|promoted_into_current_role",
    );
    expect(formData.get("weight")).toBe("high");
  });
});
