import { soleThreadView } from "@/test/sourcing-thread-view";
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
  ...soleThreadView,
  analysis: "none" as const,
  analyzeBlockedReason: null,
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

/** Opens a row's Edit popover and returns queries scoped to it: the popover
 * portals out of the row, so a row-scoped query never sees its fields. */
async function openEditor(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
  return within(await screen.findByRole("dialog"));
}

describe("SourcingChecklist", () => {
  it("renders the three always-visible sections from server-computed data", () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    expect(screen.getByText("Search pool")).toBeInTheDocument();
    expect(screen.getByText("Account Executive")).toBeInTheDocument();
    expect(screen.getByText("Requirements")).toBeInTheDocument();
    expect(screen.getByText("Worked at Ramp")).toBeInTheDocument();
    // The rule sentence only repeats the label, so the row does not print it.
    expect(screen.queryByText("worked at Ramp")).toBeNull();
    expect(
      screen.getByText("12-24 months in current role"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("12–24 months in the current role"),
    ).toBeInTheDocument();
    expect(screen.getByText("-3/+12 mo")).toBeInTheDocument();
    expect(screen.getByText("Preferences")).toBeInTheDocument();
    expect(screen.getByText("Promoted into current role")).toBeInTheDocument();
    // Editors stay closed until a row's Edit button opens them.
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByLabelText("Min (mo)")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders its footer slot last, after the version line and outside any form", () => {
    renderWithIntl(
      <SourcingChecklist
        archived={false}
        footer={<p data-testid="footer-slot">Footer</p>}
        view={view}
      />,
    );
    const slot = screen.getByTestId("footer-slot");
    const card = slot.closest('[data-slot="card"]')!;
    expect(card.lastElementChild).toBe(slot);
    expect(slot.closest("form")).toBeNull();
    expect(
      screen.getByText(/Version 2/u).compareDocumentPosition(slot) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens a row's editor from its Edit button and names the rule in the header", async () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const dialog = await openEditor("Edit allowance: Worked at Ramp");
    expect(screen.getByRole("dialog", { name: "Allowance" })).toBeVisible();
    expect(dialog.getByText("worked at Ramp")).toBeInTheDocument();
    expect(dialog.getByLabelText("Min (mo)")).toBeInTheDocument();
    expect(dialog.getByLabelText("Max (mo)")).toBeInTheDocument();
  });

  it("omits the rule caption when it only repeats the label", () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const row = screen.getByText("Worked at Ramp").closest("li") as HTMLElement;
    expect(within(row).queryByText("worked at Ramp")).toBeNull();
  });

  it("hides Definitions when there are none", () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    expect(screen.queryByRole("heading", { name: "Definitions" })).toBeNull();
    expect(screen.queryByText("No definitions yet.")).toBeNull();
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
        scoped.queryByRole("button", { name: /Edit allowance/u }),
      ).toBeNull();
      // Removal still works through the shared chip form.
      expect(
        scoped.getByRole("button", {
          name: "Remove requirement: Has worked on payments infrastructure",
        }),
      ).toHaveAttribute("value", "requirement|payments-infra");
    });

    it("keeps the allowance editor on a code requirement beside a judgement one", () => {
      renderWithIntl(<SourcingChecklist archived={false} view={judgedView} />);
      const codeRow = screen
        .getByText("12-24 months in current role")
        .closest("li") as HTMLElement;
      expect(
        within(codeRow).getByRole("button", {
          name: "Edit allowance: 12-24 months in current role",
        }),
      ).toBeInTheDocument();
      expect(within(codeRow).queryByText("AI-judged")).toBeNull();
    });

    it("labels a judgement preference AI-judged and keeps its weight control", async () => {
      renderWithIntl(<SourcingChecklist archived={false} view={judgedView} />);
      const row = screen.getByText("mentors other engineers").closest("li");
      expect(row).not.toBeNull();
      const scoped = within(row as HTMLElement);
      expect(scoped.getByText("AI-judged")).toBeInTheDocument();
      expect(scoped.getByText("Low")).toBeInTheDocument();
      const dialog = await openEditor("Edit weight: mentors other engineers");
      expect(
        dialog.getByRole("button", {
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
      expect(screen.getByText("5–10 years of experience")).toBeInTheDocument();
      expect(screen.getByText("±2 yr")).toBeInTheDocument();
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
        within(row).queryByRole("button", { name: /Edit allowance/u }),
      ).toBeNull();
    });
  });

  describe("inference labels, allowance sides and minimum stints (PRO-313)", () => {
    const requirement = (
      overrides: Record<string, unknown>,
    ): SourcingWorkspaceView["checklistRequirements"][number] =>
      Object.freeze({
        allowanceMaxMonths: null,
        allowanceMinMonths: null,
        allowanceUnit: "years" as const,
        id: "requirement",
        label: "Requirement",
        origin: "agent" as const,
        rule: Object.freeze({
          kind: "estimated_age" as const,
          max: 25,
          min: null,
        }),
        ...overrides,
      }) as SourcingWorkspaceView["checklistRequirements"][number];

    const renderRequirements = (
      ...requirements: SourcingWorkspaceView["checklistRequirements"][number][]
    ) =>
      renderWithIntl(
        <SourcingChecklist
          archived={false}
          view={{
            ...view,
            checklistRequirements: Object.freeze(requirements),
          }}
        />,
      );

    const rowOf = (label: string) =>
      screen.getByText(label).closest("li") as HTMLElement;

    it("labels an estimated-age requirement and explains the estimate, without a gender badge", () => {
      renderRequirements(requirement({ id: "age", label: "Under 25" }));
      const row = rowOf("Under 25");
      expect(within(row).getByText("Estimated")).toBeInTheDocument();
      expect(
        within(row).getByText(/Age is estimated from education dates/u),
      ).toHaveAttribute("id", "age-estimate-note");
      expect(within(row).queryByText("Inferred from first name")).toBeNull();
    });

    it("labels a gender requirement, explains the inference and offers no stepper or allowance text", () => {
      renderRequirements(
        requirement({
          allowanceMinMonths: 2,
          allowanceUnit: "none" as const,
          id: "woman",
          label: "A woman",
          rule: Object.freeze({
            kind: "inferred_gender" as const,
            value: "female" as const,
          }),
        }),
      );
      const row = rowOf("A woman");
      expect(
        within(row).getByText("Inferred from first name"),
      ).toBeInTheDocument();
      expect(
        within(row).getByText(/Gender is inferred from the first name/u),
      ).toBeInTheDocument();
      expect(within(row).queryByText("Estimated")).toBeNull();
      expect(within(row).queryByRole("spinbutton")).toBeNull();
      expect(within(row).queryByText(/±/u)).toBeNull();
    });

    it("gives a graduation requirement no inference badge", () => {
      renderRequirements(
        requirement({
          id: "grad",
          label: "Recent graduate",
          rule: Object.freeze({
            kind: "years_since_graduation" as const,
            max: 5,
            min: null,
          }),
        }),
      );
      const row = rowOf("Recent graduate");
      expect(within(row).queryByText("Estimated")).toBeNull();
      expect(within(row).queryByText("Inferred from first name")).toBeNull();
    });

    it("keeps the badge when an age predicate sits inside a group", () => {
      renderRequirements(
        requirement({
          id: "grouped",
          label: "Young, at Ramp",
          rule: Object.freeze({
            kind: "group" as const,
            op: "and" as const,
            rules: Object.freeze([
              Object.freeze({
                kind: "estimated_age" as const,
                max: 30,
                min: null,
              }),
              Object.freeze({
                kind: "inferred_gender" as const,
                value: "male" as const,
              }),
            ]),
          }),
        }),
      );
      const row = rowOf("Young, at Ramp");
      expect(within(row).getByText("Estimated")).toBeInTheDocument();
      expect(
        within(row).getByText("Inferred from first name"),
      ).toBeInTheDocument();
    });

    it.each([
      [36, "for at least 3 years"],
      [12, "for at least 1 year"],
      [18, "for at least 18 months"],
      [1, "for at least 1 month"],
    ])("reads a %i month minimum stint as %s", (minMonths, text) => {
      renderRequirements(
        requirement({
          allowanceMinMonths: null,
          allowanceUnit: "points" as const,
          id: "series-c",
          label: "Series C company",
          rule: Object.freeze({
            definitionId: "series-c",
            kind: "employer_definition" as const,
            minMonths,
            quantifier: "any" as const,
          }),
        }),
      );
      expect(
        within(rowOf("Series C company")).getByText(
          new RegExp(`any employer meets "series-c" ${text}`, "u"),
        ),
      ).toBeInTheDocument();
    });

    it("leaves a rule with no minimum stint unchanged", () => {
      renderRequirements(
        requirement({
          allowanceUnit: "points" as const,
          id: "series-c",
          label: "Series C company",
          rule: Object.freeze({
            definitionId: "series-c",
            kind: "employer_definition" as const,
            minMonths: null,
            quantifier: "any" as const,
          }),
        }),
      );
      expect(
        within(rowOf("Series C company")).getByText(
          'any employer meets "series-c"',
        ),
      ).toBeInTheDocument();
    });

    it("shows only the Max (yr) stepper on an upper-bound age rule, described by the estimate note", async () => {
      saveSourcingChecklistTuningAction.mockResolvedValueOnce({
        lockVersion: "2",
        rescoreTriggered: true,
        status: "success",
        versionId: "55555555-5555-4555-8555-555555555555",
        versionNumber: 2,
      });
      renderRequirements(
        requirement({
          allowanceMaxMonths: 2,
          id: "age",
          label: "Under 25",
        }),
      );
      const dialog = await openEditor("Edit allowance: Under 25");
      expect(dialog.queryByText("Min (yr)")).toBeNull();
      expect(dialog.getByText("Max (yr)")).toBeInTheDocument();
      expect(dialog.getByRole("textbox")).toHaveAttribute(
        "aria-describedby",
        "age-estimate-note",
      );

      fireEvent.click(dialog.getByRole("button", { name: "Increase" }));
      fireEvent.click(
        dialog.getByRole("button", { name: "Save allowance: Under 25" }),
      );
      await waitFor(() =>
        expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
      );
      const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
      expect(formData.get("allowanceMax")).toBe("3");
      expect(formData.get("allowanceMin")).toBe("");
      // A saved result closes the popover and hands focus back to Edit.
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Edit allowance: Under 25" }),
        ).toHaveFocus(),
      );
    });

    it("shows both year sides on a two-sided age rule and no month labels on years of experience", async () => {
      renderRequirements(
        requirement({
          allowanceMaxMonths: 2,
          allowanceMinMonths: 2,
          id: "age",
          label: "Between 21 and 25",
          rule: Object.freeze({
            kind: "estimated_age" as const,
            max: 25,
            min: 21,
          }),
        }),
        requirement({
          allowanceMinMonths: 1,
          id: "yoe",
          label: "Five years in",
          rule: Object.freeze({
            kind: "years_of_experience" as const,
            max: null,
            min: 5,
          }),
        }),
      );
      const age = await openEditor("Edit allowance: Between 21 and 25");
      expect(age.getByText("Min (yr)")).toBeInTheDocument();
      expect(age.getByText("Max (yr)")).toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const yoe = await openEditor("Edit allowance: Five years in");
      expect(yoe.getByText("Min (yr)")).toBeInTheDocument();
      expect(yoe.queryByText("Max (yr)")).toBeNull();
      expect(yoe.queryByText(/\(mo\)/u)).toBeNull();
    });

    it("hides the unset side of a one-bound months rule but keeps a stored value visible", async () => {
      renderRequirements(
        requirement({
          allowanceMaxMonths: null,
          allowanceMinMonths: 3,
          allowanceUnit: "months" as const,
          id: "tenure",
          label: "A year in the role",
          rule: Object.freeze({
            kind: "role_tenure_months" as const,
            max: null,
            min: 12,
          }),
        }),
        requirement({
          allowanceMaxMonths: 6,
          allowanceMinMonths: 3,
          allowanceUnit: "months" as const,
          id: "tenure-stored",
          label: "A year with a stored ceiling",
          rule: Object.freeze({
            kind: "role_tenure_months" as const,
            max: null,
            min: 12,
          }),
        }),
      );
      const plain = await openEditor("Edit allowance: A year in the role");
      expect(plain.getByText("Min (mo)")).toBeInTheDocument();
      expect(plain.queryByText("Max (mo)")).toBeNull();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const stored = await openEditor(
        "Edit allowance: A year with a stored ceiling",
      );
      expect(stored.getByText("Max (mo)")).toBeInTheDocument();
    });

    it("stops the years stepper at ten", async () => {
      renderRequirements(
        requirement({ allowanceMaxMonths: 10, id: "age", label: "Under 25" }),
      );
      const dialog = await openEditor("Edit allowance: Under 25");
      expect(dialog.getByRole("button", { name: "Increase" })).toBeDisabled();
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

  it.each([
    ["current_company", "currentCompany", "Currently at Rippling"],
    ["past_company", "pastCompany", "Previously at Rippling"],
    ["any_company", "anyCompany", "Worked at Rippling"],
  ] as const)(
    "shows a derived %s chip's text, Safe narrowing badge and no remove control (PRO-460)",
    (field, displayGroup, text) => {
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
                    displayGroup,
                    field,
                    format: "value" as const,
                    key: `${field}|include|Rippling`,
                    max: null,
                    min: null,
                    mode: "include" as const,
                    origin: null,
                    radiusKm: null,
                    value: "Rippling",
                  }),
                ]),
                group: displayGroup,
              }),
            ]),
          }}
        />,
      );
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.getByText("Safe narrowing")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: new RegExp(`^Remove ${text}`, "u"),
        }),
      ).toBeNull();
    },
  );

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
    expect(formData.get("threadId")).toBe(soleThreadView.threadId);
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
      screen.queryByRole("button", { name: /^Edit (allowance|weight)/u }),
    ).toBeNull();
    // The weight stays readable as a badge without its editor.
    expect(screen.getByText("Medium")).toBeInTheDocument();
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
                raisedWithinMonths: null,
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

  // PRO-313 F4: the two definition checkboxes used to carry their own
  // `name`, so a ticked box posted an extra `notAcquiredCheckbox` /
  // `notPublicCheckbox` key and the strict action rejected the whole form.
  describe.each([
    ["Not acquired", "notAcquired", "notAcquiredCheckbox"],
    ["Not public", "notPublic", "notPublicCheckbox"],
  ] as const)("the %s checkbox (PRO-313)", (label, field, strayKey) => {
    const openDefinition = () => {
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
                  raisedWithinMonths: null,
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
    };

    it("posts the checked value under the field name and no stray key", async () => {
      openDefinition();
      fireEvent.click(screen.getByRole("checkbox", { name: label }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
      );
      const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
      expect(formData.getAll(field)).toEqual(["true"]);
      expect(formData.has(strayKey)).toBe(false);
    });

    it("posts false when the box is left unticked", async () => {
      openDefinition();
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
      );
      const [, formData] = saveSourcingChecklistTuningAction.mock.calls[0]!;
      expect(formData.getAll(field)).toEqual(["false"]);
      expect(formData.has(strayKey)).toBe(false);
    });
  });

  describe("definition stage, headcount and predicate text (PRO-313)", () => {
    type Predicate = {
      foundedAfter: number | null;
      fundingStages: readonly string[] | null;
      maxHeadcount: number | null;
      measured: "today" | "while_there";
      minHeadcount: number | null;
      minHeadcountGrowthPctPerYear: number;
      minTotalRaisedUsd: number;
      notAcquired: boolean;
      notPublic: boolean;
      raisedWithinMonths: number | null;
    };
    const renderDefinition = (overrides: Partial<Predicate> = {}) =>
      renderWithIntl(
        <SourcingChecklist
          archived={false}
          view={
            {
              ...view,
              checklistDefinitions: Object.freeze([
                Object.freeze({
                  id: "series-c",
                  name: "Series C company",
                  predicate: Object.freeze({
                    foundedAfter: null,
                    fundingStages: null,
                    maxHeadcount: null,
                    measured: "while_there" as const,
                    minHeadcount: null,
                    minHeadcountGrowthPctPerYear: 0,
                    minTotalRaisedUsd: 0,
                    notAcquired: false,
                    notPublic: false,
                    raisedWithinMonths: null,
                    ...overrides,
                  }),
                  usedByCount: 1,
                }),
              ]),
            } as unknown as SourcingWorkspaceView
          }
        />,
      );
    const openForm = () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: "Edit definition: Series C company",
        }),
      );
    const save = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(saveSourcingChecklistTuningAction).toHaveBeenCalledOnce(),
      );
      return saveSourcingChecklistTuningAction.mock.calls[0]![1];
    };

    it("reads a stage-only definition", () => {
      renderDefinition({ fundingStages: ["series_c"] });
      expect(
        screen.getByText("Series C stage · measured while there"),
      ).toBeInTheDocument();
    });

    it("lists several stages in contract order", () => {
      renderDefinition({ fundingStages: ["series_a", "seed"] });
      expect(
        screen.getByText("Seed or Series A stage · measured while there"),
      ).toBeInTheDocument();
    });

    it("reads stage and both headcount bounds with a zero growth floor", () => {
      renderDefinition({
        fundingStages: ["series_c"],
        maxHeadcount: 200,
        minHeadcount: 50,
      });
      expect(
        screen.getByText(
          "Series C stage · 50–200 people · measured while there",
        ),
      ).toBeInTheDocument();
    });

    it("reads a minimum-only and a maximum-only headcount", () => {
      renderDefinition({ minHeadcount: 1000 });
      expect(
        screen.getByText("at least 1,000 people · measured while there"),
      ).toBeInTheDocument();
    });

    it("reads a maximum-only headcount", () => {
      renderDefinition({ maxHeadcount: 200, measured: "today" });
      expect(
        screen.getByText("at most 200 people · measured today"),
      ).toBeInTheDocument();
    });

    it("keeps the growth text when the floor is above zero", () => {
      renderDefinition({
        fundingStages: ["series_c"],
        minHeadcountGrowthPctPerYear: 20,
      });
      expect(
        screen.getByText(
          "Series C stage · headcount growth >= 20%/yr, measured while there",
        ),
      ).toBeInTheDocument();
    });

    it("keeps the growth text for a definition with no stage or headcount", () => {
      renderDefinition();
      expect(
        screen.getByText("headcount growth >= 0%/yr, measured while there"),
      ).toBeInTheDocument();
    });

    it("writes the founded year without a thousands separator", () => {
      renderDefinition({ foundedAfter: 2015 });
      expect(screen.getByText(/founded after 2015/u)).toBeInTheDocument();
    });

    it("shows twelve stage checkboxes in one named group, ticked from the predicate", () => {
      renderDefinition({ fundingStages: ["seed", "series_d"] });
      openForm();
      const group = screen.getByRole("group", { name: "Funding stage" });
      const boxes = within(group).getAllByRole("checkbox");
      expect(boxes).toHaveLength(12);
      expect(
        within(group).getByRole("checkbox", { name: "Seed" }),
      ).toBeChecked();
      expect(
        within(group).getByRole("checkbox", { name: "Series D" }),
      ).toBeChecked();
      expect(
        within(group).getByRole("checkbox", { name: "IPO" }),
      ).not.toBeChecked();
    });

    it("posts ticked stages in contract order", async () => {
      renderDefinition();
      openForm();
      fireEvent.click(screen.getByRole("checkbox", { name: "Series C" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Seed" }));
      const formData = await save();
      expect(formData.getAll("fundingStages")).toEqual(["seed,series_c"]);
    });

    it("posts an empty stage field when every box is unticked", async () => {
      renderDefinition({ fundingStages: ["series_c"] });
      openForm();
      fireEvent.click(screen.getByRole("checkbox", { name: "Series C" }));
      const formData = await save();
      expect(formData.getAll("fundingStages")).toEqual([""]);
    });

    it("prefills the headcount inputs and posts a cleared one as empty", async () => {
      renderDefinition({ maxHeadcount: 200, minHeadcount: 50 });
      openForm();
      expect(screen.getByLabelText("Minimum headcount")).toHaveValue(50);
      expect(screen.getByLabelText("Maximum headcount")).toHaveValue(200);
      fireEvent.change(screen.getByLabelText("Minimum headcount"), {
        target: { value: "" },
      });
      const formData = await save();
      expect(formData.get("minHeadcount")).toBe("");
      expect(formData.get("maxHeadcount")).toBe("200");
    });

    it("refuses an inverted range before posting and clears the error on the next edit", async () => {
      renderDefinition();
      openForm();
      fireEvent.change(screen.getByLabelText("Minimum headcount"), {
        target: { value: "500" },
      });
      fireEvent.change(screen.getByLabelText("Maximum headcount"), {
        target: { value: "50" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(
        await screen.findByText(
          "Minimum headcount can't be more than the maximum.",
        ),
      ).toBeInTheDocument();
      expect(saveSourcingChecklistTuningAction).not.toHaveBeenCalled();
      for (const label of ["Minimum headcount", "Maximum headcount"]) {
        const input = screen.getByLabelText(label);
        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(input).toHaveAttribute(
          "aria-describedby",
          "series-c-headcount-error",
        );
      }

      fireEvent.change(screen.getByLabelText("Minimum headcount"), {
        target: { value: "40" },
      });
      expect(
        screen.queryByText("Minimum headcount can't be more than the maximum."),
      ).toBeNull();
      expect(screen.getByLabelText("Minimum headcount")).not.toHaveAttribute(
        "aria-invalid",
      );
    });

    it("stays open when reopened after a save", async () => {
      saveSourcingChecklistTuningAction.mockResolvedValueOnce({
        lockVersion: "2",
        rescoreTriggered: false,
        status: "success",
        versionId: "33333333-3333-4333-8333-333333333333",
        versionNumber: 2,
      });
      renderDefinition();
      openForm();
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(screen.queryByLabelText("Measured")).not.toBeInTheDocument(),
      );

      openForm();
      expect(screen.getByLabelText("Measured")).toBeInTheDocument();
    });

    it("explains that Measured also governs stage and size", () => {
      renderDefinition();
      openForm();
      expect(screen.getByLabelText("Measured")).toBeInTheDocument();
      expect(
        screen.getByText(/Applies to stage, size and growth/u),
      ).toBeInTheDocument();
    });

    describe("raised-within window (PRO-318)", () => {
      const noteText =
        'Read from round dates, whatever "measured" says. With no stage named, any equity round counts, but not debt, grants or secondary sales. A round up to 3 months earlier is a near miss, and a company with no funding record reads Not known.';

      it.each<[string, Partial<Predicate>, string]>([
        [
          "one stage",
          { fundingStages: ["series_c"], raisedWithinMonths: 12 },
          "raised Series C in the last 12 months",
        ],
        [
          "no stage",
          { raisedWithinMonths: 12 },
          "raised a round in the last 12 months",
        ],
        [
          "IPO alone",
          { fundingStages: ["ipo"], raisedWithinMonths: 18 },
          "went public in the last 18 months",
        ],
        [
          "a single month",
          { fundingStages: ["series_c"], raisedWithinMonths: 1 },
          "raised Series C in the last month",
        ],
        [
          "two stages in contract order",
          { fundingStages: ["series_d", "series_c"], raisedWithinMonths: 12 },
          "raised Series C or Series D in the last 12 months",
        ],
        [
          "a stage and the IPO",
          { fundingStages: ["ipo", "series_c"], raisedWithinMonths: 12 },
          "raised Series C or went public in the last 12 months",
        ],
        [
          "a headcount range",
          {
            fundingStages: ["series_c"],
            maxHeadcount: 200,
            minHeadcount: 50,
            raisedWithinMonths: 12,
          },
          "raised Series C in the last 12 months · 50–200 people · size measured while there",
        ],
        [
          "a growth floor",
          {
            fundingStages: ["series_c"],
            minHeadcountGrowthPctPerYear: 20,
            raisedWithinMonths: 12,
          },
          "raised Series C in the last 12 months · headcount growth >= 20%/yr, measured while there",
        ],
        [
          "a headcount range, a growth floor and measured today",
          {
            fundingStages: ["series_c"],
            maxHeadcount: 200,
            measured: "today",
            minHeadcount: 50,
            minHeadcountGrowthPctPerYear: 20,
            raisedWithinMonths: 12,
          },
          "raised Series C in the last 12 months · 50–200 people · headcount growth >= 20%/yr, measured today",
        ],
        [
          "an earlier condition",
          {
            fundingStages: ["series_c"],
            minTotalRaisedUsd: 20_000_000,
            notAcquired: true,
            raisedWithinMonths: 24,
          },
          "not acquired · raised >= $20M · raised Series C in the last 24 months",
        ],
      ])("reads %s", (_name, overrides, sentence) => {
        renderDefinition(overrides);
        expect(screen.getByText(sentence)).toBeInTheDocument();
      });

      it("leaves a definition without a window exactly as before", () => {
        renderDefinition({ fundingStages: ["series_c"] });
        expect(
          screen.getByText("Series C stage · measured while there"),
        ).toBeInTheDocument();
        expect(screen.queryByText(noteText)).toBeNull();
      });

      it("explains how a window is read", () => {
        renderDefinition({
          fundingStages: ["series_c"],
          raisedWithinMonths: 12,
        });
        expect(screen.getByText(noteText)).toBeInTheDocument();
      });

      it("offers a labelled months field inside the Funding stage group", () => {
        renderDefinition({ fundingStages: ["series_c"] });
        openForm();
        const group = screen.getByRole("group", { name: "Funding stage" });
        const input = within(group).getByLabelText("Raised within (months)");
        expect(input).toHaveAttribute("type", "number");
        expect(input).toHaveAttribute("min", "1");
        expect(input).toHaveAttribute("max", "120");
        expect(input).toHaveAttribute("step", "1");
        expect(input).toHaveAttribute("placeholder", "Any time");
        expect(input).toHaveAttribute(
          "aria-describedby",
          "series-c-raised-within-hint",
        );
        expect(
          document.getElementById("series-c-raised-within-hint"),
        ).toHaveTextContent("Whole months, 1 to 120");
        expect(within(group).getAllByRole("checkbox")).toHaveLength(12);
      });

      it("prefills a stored window and posts it unchanged", async () => {
        renderDefinition({ raisedWithinMonths: 12 });
        openForm();
        expect(screen.getByLabelText("Raised within (months)")).toHaveValue(12);
        const formData = await save();
        expect(formData.getAll("raisedWithinMonths")).toEqual(["12"]);
      });

      it("posts a typed window", async () => {
        renderDefinition({ raisedWithinMonths: 12 });
        openForm();
        fireEvent.change(screen.getByLabelText("Raised within (months)"), {
          target: { value: "24" },
        });
        const formData = await save();
        expect(formData.getAll("raisedWithinMonths")).toEqual(["24"]);
      });

      it("posts an empty field when the window is cleared", async () => {
        renderDefinition({ raisedWithinMonths: 12 });
        openForm();
        fireEvent.change(screen.getByLabelText("Raised within (months)"), {
          target: { value: "" },
        });
        const formData = await save();
        expect(formData.getAll("raisedWithinMonths")).toEqual([""]);
      });

      it("is empty for a definition with no window", async () => {
        renderDefinition();
        openForm();
        expect(screen.getByLabelText("Raised within (months)")).toHaveValue(
          null,
        );
        const formData = await save();
        expect(formData.getAll("raisedWithinMonths")).toEqual([""]);
      });
    });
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
    const dialog = await openEditor(
      "Edit allowance: 12-24 months in current role",
    );
    const saveButton = dialog.getByRole("button", {
      name: "Save allowance: 12-24 months in current role",
    });
    expect(saveButton).toBeDisabled();

    fireEvent.click(dialog.getAllByRole("button", { name: "Increase" })[0]!);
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

    // The popover closes on success; its message moves to the row.
    expect(
      await within(row).findByText(
        "Version 3 saved · re-checking scanned people.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Edit allowance: 12-24 months in current role",
        }),
      ).toHaveFocus(),
    );
  });

  it("keeps the editor open and shows the refusal when a save fails", async () => {
    saveSourcingChecklistTuningAction.mockResolvedValueOnce({
      code: "run-active",
      status: "error",
    });
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const dialog = await openEditor(
      "Edit allowance: 12-24 months in current role",
    );
    fireEvent.click(dialog.getAllByRole("button", { name: "Increase" })[0]!);
    fireEvent.click(
      dialog.getByRole("button", {
        name: "Save allowance: 12-24 months in current role",
      }),
    );
    expect(await dialog.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes the editor without saving on Escape or Cancel and reopens from the saved values", async () => {
    renderWithIntl(<SourcingChecklist archived={false} view={view} />);
    const name = "Edit allowance: 12-24 months in current role";
    const dialog = await openEditor(name);
    const [minimum] = dialog.getAllByRole("textbox");
    fireEvent.click(dialog.getAllByRole("button", { name: "Increase" })[0]!);
    expect(minimum).toHaveValue("4");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name })).toHaveFocus(),
    );

    const reopened = await openEditor(name);
    expect(reopened.getAllByRole("textbox")[0]).toHaveValue("3");
    fireEvent.click(reopened.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saveSourcingChecklistTuningAction).not.toHaveBeenCalled();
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
    const dialog = await openEditor(
      "Edit allowance: Worked at a high-growth company",
    );
    expect(dialog.queryByText("Max (mo)")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Increase" }));
    fireEvent.click(
      dialog.getByRole("button", {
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
    const dialog = await openEditor("Edit weight: Promoted into current role");
    const saveButton = dialog.getByRole("button", {
      name: "Save weight: Promoted into current role",
    });
    expect(saveButton).toBeDisabled();

    const trigger = dialog.getByRole("combobox");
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

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Edit weight: Promoted into current role",
        }),
      ).toHaveFocus(),
    );
    expect(
      screen
        .getByText("Promoted into current role")
        .closest("li")!
        .querySelector("[role='alert']"),
    ).not.toBeNull();
  });
});
