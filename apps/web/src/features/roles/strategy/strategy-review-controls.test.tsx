import type { StrategyWorkspaceSnapshot } from "@provena/application";
import type {
  StrategyContentV1,
  StrategyContentV2,
  StrategyContentV3,
} from "@provena/contracts/browser";
import {
  syntheticStrategyContent,
  syntheticStrategyGrounding,
} from "@provena/testkit";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  edit: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("@/features/roles/strategy/strategy-review-actions", () => ({
  approveStrategyAction: mocks.approve,
  editStrategyAction: mocks.edit,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { StrategyReviewControls } from "./strategy-review-controls";

const ids = Object.freeze({
  approval: "00000000-0000-4000-8000-000000000901",
  approvalKey: "00000000-0000-4000-8000-000000000902",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000403",
  companyBrainVersion: "00000000-0000-4000-8000-000000000402",
  editKey: "00000000-0000-4000-8000-000000000903",
  member: "00000000-0000-4000-8000-000000000101",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000501",
  roleBrainVersion: "00000000-0000-4000-8000-000000000502",
  strategy: "00000000-0000-4000-8000-000000000701",
  strategyVersion: "00000000-0000-4000-8000-000000000702",
});
const contentChecksum = "b".repeat(64);

function workspace(
  overrides: Partial<StrategyWorkspaceSnapshot> = {},
): StrategyWorkspaceSnapshot {
  return Object.freeze({
    company: Object.freeze({
      id: ids.company,
      name: "Synthetic Company",
      status: "active" as const,
    }),
    companyBrain: Object.freeze({
      coverageState: "all_supported" as const,
      currentSchemaVersion: 2,
      currentVersionId: ids.companyBrainVersion,
      id: ids.companyBrain,
    }),
    currentVersion: Object.freeze({
      aiRun: null,
      companyBrainVersionId: ids.companyBrainVersion,
      content: syntheticStrategyContent,
      contentChecksum,
      createdAt: new Date("2026-09-03T12:00:00.000Z"),
      creationChannel: "brain_generation" as const,
      criteriaDisplayText:
        "Prioritize outbound builders.\nExclude current AEs.",
      criteriaSchemaVersion: 1 as const,
      filtersDisplayText: "Current title is BDR or SDR.\nCountry is Canada.",
      filtersSchemaVersion: 1 as const,
      grounding: syntheticStrategyGrounding,
      groundingChecksum: "c".repeat(64),
      id: ids.strategyVersion,
      initiatedByMemberId: ids.member,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
      parentVersionId: null,
      reason: null,
      roleBrainVersionId: ids.roleBrainVersion,
      schemaVersion: 2 as const,
      snapshotChecksum: "d".repeat(64),
      versionNumber: 3,
    }),
    generationEligible: false,
    generationRoutePools: null,
    latestApproval: null,
    regenerationReason: null,
    latestGeneration: null,
    role: Object.freeze({
      id: ids.role,
      status: "draft" as const,
      title: "Synthetic Role",
    }),
    roleBrain: Object.freeze({
      currentSchemaVersion: 1,
      currentVersionId: ids.roleBrainVersion,
      id: ids.roleBrain,
      latestApprovedVersionId: ids.roleBrainVersion,
    }),
    state: "generated_unreviewed" as const,
    strategy: Object.freeze({ id: ids.strategy, lockVersion: 4 }),
    unavailableReason: null,
    ...overrides,
  });
}

function renderReview(value = workspace()) {
  return renderWithIntl(
    <StrategyReviewControls
      approvalIdempotencyKey={ids.approvalKey}
      editIdempotencyKey={ids.editKey}
      workspace={value}
    />,
  );
}

function correlatedContextContent(): StrategyContentV1 {
  return Object.freeze({
    ...syntheticStrategyContent,
    filters: Object.freeze({
      ...syntheticStrategyContent.filters,
      root: Object.freeze({
        ...syntheticStrategyContent.filters.root,
        children: Object.freeze([
          Object.freeze({
            id: "current_target",
            kind: "same_employment" as const,
            predicate: Object.freeze({
              children: Object.freeze([
                Object.freeze({
                  comparison: "lt" as const,
                  field: "current_company_headcount" as const,
                  id: "target_headcount",
                  kind: "integer_bound" as const,
                  value: 500,
                }),
                Object.freeze({
                  children: Object.freeze([
                    Object.freeze({
                      field: "current_title" as const,
                      id: "target_titles",
                      kind: "set" as const,
                      polarity: "include" as const,
                      values: Object.freeze(["BDR", "SDR"]),
                    }),
                    Object.freeze({
                      field: "current_company_name" as const,
                      id: "target_company",
                      kind: "set" as const,
                      polarity: "include" as const,
                      values: Object.freeze(["Synthetic Company"]),
                    }),
                  ]),
                  id: "current_target_options",
                  kind: "any" as const,
                }),
              ]),
              id: "current_target_predicate",
              kind: "all" as const,
            }),
            scope: "current" as const,
          }),
          syntheticStrategyContent.filters.root.children[1]!,
        ]),
      }),
    }),
  });
}

function executableV2Content(): StrategyContentV2 {
  return Object.freeze({
    ...syntheticStrategyContent,
    filters: Object.freeze({
      ...syntheticStrategyContent.filters,
      root: Object.freeze({
        ...syntheticStrategyContent.filters.root,
        children: Object.freeze(
          syntheticStrategyContent.filters.root.children.map((child) =>
            child.kind === "same_employment" && child.scope === "current"
              ? Object.freeze({
                  ...child,
                  predicate: Object.freeze({
                    ...child.predicate,
                    children: Object.freeze([
                      ...child.predicate.children,
                      Object.freeze({
                        field: "current_role_description" as const,
                        id: "target_description",
                        kind: "text" as const,
                        match: "all_words" as const,
                        polarity: "include" as const,
                        value: "distributed systems",
                      }),
                    ]),
                  }),
                })
              : child,
          ),
        ),
      }),
      schemaVersion: 2 as const,
    }),
  });
}

function executableV3Content(): StrategyContentV3 {
  const content = executableV2Content();
  return Object.freeze({
    ...content,
    filters: Object.freeze({ ...content.filters, schemaVersion: 3 as const }),
  });
}

function filtersV3Workspace() {
  const current = workspace().currentVersion!;
  return workspace({
    currentVersion: Object.freeze({
      ...current,
      content: executableV3Content(),
      filtersSchemaVersion: 3,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
    }),
  });
}

function routedV3Content(): StrategyContentV3 {
  const content = executableV3Content();
  const children = content.filters.root.children;
  return Object.freeze({
    ...content,
    filters: Object.freeze({
      ...content.filters,
      root: Object.freeze({ ...content.filters.root, kind: "any" as const }),
      routes: Object.freeze(
        children.map((child, index) =>
          Object.freeze({
            childId: child.id,
            intent: index === 0 ? "Core targets" : "Adjacent profiles",
            kind: "filtered" as const,
            share: index === 0 ? 70 : 30,
            sort:
              index === 0
                ? ("profile_updated" as const)
                : ("company_tenure" as const),
          }),
        ),
      ),
    }),
  });
}

function routedV3Workspace() {
  const current = filtersV3Workspace().currentVersion!;
  return workspace({
    currentVersion: Object.freeze({ ...current, content: routedV3Content() }),
  });
}

function optionLabels(select: HTMLElement) {
  return within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);
}

function correlatedHardContent(
  hardLeafIds: readonly ("target_headcount" | "target_titles")[],
): StrategyContentV1 {
  const content = syntheticStrategyContent;
  const candidate = content.filters.root.children[0];
  if (candidate?.kind !== "same_employment") {
    throw new Error("Expected the synthetic correlated target");
  }
  return Object.freeze({
    criteria: Object.freeze({
      items: Object.freeze([
        ...content.criteria.items,
        ...hardLeafIds.map((filterId, index) =>
          Object.freeze({
            description:
              filterId === "target_headcount"
                ? "Require experience at a company below the reviewed size."
                : "Require one of the reviewed current titles.",
            effect: "hard_exclude" as const,
            hardConstraintFilterIds: Object.freeze([filterId]),
            id:
              filterId === "target_headcount"
                ? "require_target_headcount"
                : "require_target_titles",
            label:
              filterId === "target_headcount"
                ? "Reviewed company size"
                : "Reviewed current titles",
            magnitude: null,
            ordinal: content.criteria.items.length + index,
            weightLabel: null,
          }),
        ),
      ]),
      schemaVersion: 1 as const,
    }),
    filters: Object.freeze({
      ...content.filters,
      hardConstraints: Object.freeze([
        ...content.filters.hardConstraints,
        Object.freeze({
          hardLeafIds: Object.freeze([...hardLeafIds]),
          id: candidate.id,
          kind: "same_employment_hard" as const,
          predicate: candidate.predicate,
          scope: candidate.scope,
        }),
      ]),
      root: Object.freeze({
        ...content.filters.root,
        children: Object.freeze(content.filters.root.children.slice(1)),
      }),
    }),
  });
}

function exactApproval() {
  return Object.freeze({
    approvedAt: new Date("2026-09-03T13:00:00.000Z"),
    approvedByMemberId: ids.member,
    contentChecksum,
    id: ids.approval,
    versionId: ids.strategyVersion,
  });
}

function hiddenValue(form: HTMLFormElement, name: string): string {
  const input = form.elements.namedItem(name);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Missing hidden input: ${name}`);
  }
  return input.value;
}

describe("StrategyReviewControls", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    mocks.approve.mockReset();
    mocks.edit.mockReset();
    mocks.refresh.mockReset();
    vi.restoreAllMocks();
  });

  it("keeps durable filter references out of readable Strategy summaries", () => {
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          criteriaDisplayText:
            "1. [hard exclude: target_headcount] Reviewed company size — Require experience at a smaller company.",
          filtersDisplayText:
            'Targeting: current company headcount lt 500\nHard constraint: current company headcount lt 500 [hard: target_headcount]\nRoute: "Core targets" retrieves current_target by profile_updated for 100% of the batch',
        }),
      }),
    );

    const filters = screen.getByRole("region", {
      name: "Filters — who is in the pool",
    });
    const criteria = screen.getByRole("region", {
      name: "Criteria — how the pool ranks",
    });
    expect(filters).toHaveTextContent("Hard constraint");
    expect(filters).not.toHaveTextContent("target_headcount");
    expect(filters).not.toHaveTextContent("current_target");
    expect(criteria).toHaveTextContent("Hard exclude");
    expect(criteria).not.toHaveTextContent("target_headcount");
    expect(filters).toHaveTextContent("less than 500");
  });

  it("opens a one-block Criteria editor and reveals the required reason only after change", () => {
    renderReview();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Criteria — how the pool ranks",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    expect(
      within(dialog).getByRole("button", { name: "Close Strategy editor" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByLabelText("Reason for this change"),
    ).not.toBeInTheDocument();
    const labels = within(dialog).getAllByLabelText("Readable label");
    fireEvent.change(labels[0]!, { target: { value: "Pipeline builder" } });

    const reason = within(dialog).getByLabelText("Reason for this change");
    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeDisabled();
    fireEvent.change(reason, {
      target: { value: "Clarifies the ranking signal" },
    });
    expect(save).toBeEnabled();

    const form = save.closest("form");
    expect(form).not.toBeNull();
    const edit = JSON.parse(hiddenValue(form!, "editSnapshot"));
    expect(edit).toMatchObject({
      changeKind: "criteria",
      criteria: { schemaVersion: 1 },
      schemaVersion: 1,
    });
    expect(edit.criteria.items[0]).toMatchObject({
      label: "Pipeline builder",
    });
    expect(edit).not.toHaveProperty("filters");
    expect(hiddenValue(form!, "expectedCurrentVersionId")).toBe(
      ids.strategyVersion,
    );
    expect(hiddenValue(form!, "expectedContentChecksum")).toBe(contentChecksum);
    expect(hiddenValue(form!, "expectedRootLockVersion")).toBe("4");
    expect(hiddenValue(form!, "idempotencyKey")).toBe(ids.editKey);
  });

  it("keeps Filters V2 directly editable with current-role description in its employment", () => {
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: executableV2Content(),
          filtersSchemaVersion: 2,
          mappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v2",
        }),
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    const descriptionField = within(dialog).getByDisplayValue(
      "Current role description",
    );
    const condition = descriptionField.closest(".grid") as HTMLElement | null;
    expect(condition).not.toBeNull();
    fireEvent.change(within(condition!).getByLabelText("Value"), {
      target: { value: "distributed data systems" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Clarify the current-role evidence" },
    });

    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeEnabled();
    const edit = JSON.parse(hiddenValue(save.closest("form")!, "editSnapshot"));
    expect(edit).toMatchObject({
      changeKind: "filters",
      filters: { schemaVersion: 2 },
      schemaVersion: 1,
    });
    expect(JSON.stringify(edit)).toContain("current_role_description");
    expect(JSON.stringify(edit)).toContain("distributed data systems");
  });

  it("edits a Filters V3 closed-list condition inside its employment scope", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview(filtersV3Workspace());

    fireEvent.click(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    const condition = within(dialog)
      .getByDisplayValue("Current role description")
      .closest(".grid") as HTMLElement | null;
    expect(condition).not.toBeNull();
    fireEvent.change(within(condition!).getByLabelText("Condition type"), {
      target: { value: "enum_set" },
    });
    expect(
      optionLabels(within(condition!).getByLabelText("Profile field")),
    ).toEqual([
      "Current seniority",
      "Current job function",
      "Current company status",
    ]);
    fireEvent.click(
      within(condition!).getByRole("checkbox", { name: "Senior" }),
    );
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Require the reviewed seniority" },
    });

    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeEnabled();
    const edit = JSON.parse(hiddenValue(save.closest("form")!, "editSnapshot"));
    expect(edit).toMatchObject({
      changeKind: "filters",
      filters: { schemaVersion: 3 },
      schemaVersion: 1,
    });
    expect(JSON.stringify(edit)).toContain(
      '{"field":"current_seniority","id":"target_description","kind":"enum_set","values":["Senior"]}',
    );
  });

  it("explains a Filters V3 route that requires and forbids current employment", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview(filtersV3Workspace());

    fireEvent.click(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    fireEvent.change(within(dialog).getAllByLabelText("Group rule")[0]!, {
      target: { value: "all" },
    });
    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Add condition" })[0]!,
    );
    const kind = within(dialog).getAllByLabelText("Condition type").at(-1)!;
    fireEvent.change(kind, { target: { value: "boolean" } });
    const condition = kind.closest(".grid") as HTMLElement;
    fireEvent.change(within(condition).getByLabelText("Profile field"), {
      target: { value: "no_current_employment" },
    });
    expect(condition).toHaveTextContent(
      "Requires the profile to have no current employment.",
    );
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Target people between roles" },
    });

    expect(dialog).toHaveTextContent("These conditions contradict each other");
    expect(dialog).not.toHaveTextContent("Finish the mechanical fields");
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();
  });

  it("shows named retrieval routes beside the Filters block", () => {
    renderReview(routedV3Workspace());

    const block = screen.getByRole("region", {
      name: "Filters — who is in the pool",
    });
    const routes = within(block).getByRole("list");
    expect(block).toHaveTextContent("Retrieval routes");
    const items = within(routes).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Route 1 · Core targets");
    expect(items[0]).toHaveTextContent(
      "Recently updated profiles first · 70% of the batch",
    );
    expect(items[1]).toHaveTextContent("Route 2 · Adjacent profiles");
    expect(items[1]).toHaveTextContent(
      "Longest company tenure first · 30% of the batch",
    );
    for (const route of routedV3Content().filters.routes ?? []) {
      expect(block).not.toHaveTextContent(route.childId);
    }
  });

  it("shows a ranked route's query and its relevance window instead of an order", () => {
    const content = routedV3Content();
    const [core, adjacent] = content.filters.routes!;
    const current = filtersV3Workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: Object.freeze({
            ...content,
            filters: Object.freeze({
              ...content.filters,
              routes: Object.freeze([
                core!,
                Object.freeze({
                  childId: adjacent!.childId,
                  intent: "Most relevant profiles",
                  kind: "ranked" as const,
                  query: "Staff Software Engineer distributed systems",
                  share: 30,
                }),
              ]),
            }),
          }),
        }),
      }),
    );

    const items = within(
      within(
        screen.getByRole("region", { name: "Filters — who is in the pool" }),
      ).getByRole("list"),
    ).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent("Route 2 · Most relevant profiles");
    expect(items[1]).toHaveTextContent(
      "by relevance to “Staff Software Engineer distributed systems” · 30% of the batch, at most 100 people",
    );
    expect(items[1]).not.toHaveTextContent("first ·");
  });

  it("lists a company-first route with its cohort query and variant", () => {
    const current = routedV3Workspace().currentVersion!;
    const content = routedV3Content();
    const [coreRoute, adjacentRoute] = content.filters.routes!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: Object.freeze({
            ...content,
            filters: Object.freeze({
              ...content.filters,
              routes: Object.freeze([
                coreRoute!,
                Object.freeze({
                  childId: adjacentRoute!.childId,
                  companyQuery: Object.freeze({
                    acquisitionStatus: "acquired" as const,
                    companyDomains: Object.freeze([]),
                    companyLimit: 20,
                    companyNames: Object.freeze(["Mercury", "Ramp"]),
                    headcountGrowth: Object.freeze({
                      comparison: "lte" as const,
                      percent: -10,
                      window: "6m" as const,
                    }),
                    headcountTotal: null,
                    industries: Object.freeze([]),
                    lastFundraiseBeforeMonths: 24,
                  }),
                  employment: "recently_left" as const,
                  intent: "Left a competitor",
                  kind: "company_cohort" as const,
                  leftWithinMonths: 6,
                  share: 30,
                  sort: "company_tenure" as const,
                }),
              ]),
            }),
          }),
        }),
      }),
    );

    const block = screen.getByRole("region", {
      name: "Filters — who is in the pool",
    });
    expect(block).toHaveTextContent("Route 2 · Left a competitor");
    expect(block).toHaveTextContent("Company-first route");
    expect(block).toHaveTextContent(
      "People who left one of up to 20 matching companies in the last 6 months",
    );
    expect(block).toHaveTextContent("Companies: Mercury or Ramp");
    expect(block).toHaveTextContent("6-month headcount growth of at most -10%");
    expect(block).toHaveTextContent("Acquired companies");
    expect(block).toHaveTextContent("Last fundraise more than 24 months ago");
  });

  it("explains that Filters V3 without routes runs as one whole-root route", () => {
    renderReview(filtersV3Workspace());
    expect(
      within(
        screen.getByRole("region", { name: "Filters — who is in the pool" }),
      ).getByText(
        "This Strategy runs as one route: the whole Filters tree, with recently updated profiles first.",
      ),
    ).toBeVisible();
  });

  it("offers removing named routes when an edit regroups the routed alternatives", () => {
    renderReview(routedV3Workspace());

    fireEvent.click(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    fireEvent.change(within(dialog).getAllByLabelText("Group rule")[0]!, {
      target: { value: "all" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Search the whole tree as one route" },
    });

    expect(dialog).toHaveTextContent(
      "Named routes no longer match these Filters",
    );
    expect(dialog).toHaveTextContent(
      "Routes Core targets and Adjacent profiles each retrieve",
    );
    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeDisabled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove named routes" }),
    );

    expect(dialog).not.toHaveTextContent(
      "Named routes no longer match these Filters",
    );
    const form = dialog.querySelector("form")!;
    const snapshot = JSON.parse(hiddenValue(form, "editSnapshot")) as {
      filters: Record<string, unknown>;
    };
    expect(Object.hasOwn(snapshot.filters, "routes")).toBe(false);
    expect(save).toBeEnabled();
  });

  it("keeps Filters V3 field of study an included all-words condition", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview(filtersV3Workspace());

    fireEvent.click(
      screen.getByRole("button", { name: "Edit Filters — who is in the pool" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Add condition" })[0]!,
    );
    const kind = within(dialog).getAllByLabelText("Condition type").at(-1)!;
    fireEvent.change(kind, { target: { value: "text" } });
    const condition = kind.closest(".grid") as HTMLElement;
    fireEvent.change(within(condition).getByLabelText("Profile field"), {
      target: { value: "education_field_of_study" },
    });
    const match = within(condition).getByLabelText("Text match");
    expect(match).toHaveValue("all_words");
    expect(optionLabels(match)).toEqual(["All words"]);
    expect(
      optionLabels(within(condition).getByLabelText("Rule behavior")),
    ).toEqual(["Include"]);
    expect(condition).toHaveTextContent(
      "Field of study always includes every word you enter.",
    );
    fireEvent.change(within(condition).getByLabelText("Value"), {
      target: { value: "computer science" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Prefer a computer science background" },
    });

    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeEnabled();
    expect(hiddenValue(save.closest("form")!, "editSnapshot")).toContain(
      '"field":"education_field_of_study"',
    );
  });

  it("limits Filters V3 top-level hard numbers to person-scope fields", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview(filtersV3Workspace());

    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add hard exclusion" }),
    );
    const kind = within(dialog).getAllByLabelText("Condition type").at(-1)!;
    expect(
      within(kind)
        .getAllByRole("option")
        .map((option) => option.getAttribute("value")),
    ).toEqual([
      "text",
      "set",
      "integer_bound",
      "recency_months",
      "radius",
      "boolean",
    ]);
    fireEvent.change(kind, { target: { value: "integer_bound" } });
    const condition = kind.closest(".grid") as HTMLElement;
    expect(
      optionLabels(within(condition).getByLabelText("Profile field")),
    ).toEqual(["Years of experience"]);
    const years = within(condition).getByLabelText("Years");
    expect(years).toHaveAttribute("min", "0");
    expect(years).toHaveAttribute("max", "60");
  });

  it("counts reason length by Unicode code points without truncating the draft", () => {
    renderReview();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Criteria — how the pool ranks",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    fireEvent.change(within(dialog).getAllByLabelText("Readable label")[0]!, {
      target: { value: "Pipeline builder" },
    });
    const reason = within(dialog).getByLabelText("Reason for this change");
    const tooLong = "😀".repeat(501);
    fireEvent.change(reason, { target: { value: tooLong } });

    expect(reason).toHaveValue(tooLong);
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();
  });

  it("discards a cancelled block draft and restores focus to its launcher", () => {
    renderReview();
    const launcher = screen.getByRole("button", {
      name: "Edit Criteria — how the pool ranks",
    });
    fireEvent.click(launcher);
    let dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    fireEvent.change(within(dialog).getAllByLabelText("Readable label")[0]!, {
      target: { value: "Unsaved label" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(launcher).toHaveFocus();

    fireEvent.click(launcher);
    dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    expect(within(dialog).getAllByLabelText("Readable label")[0]).toHaveValue(
      "Outbound builder",
    );
    expect(
      within(dialog).queryByLabelText("Reason for this change"),
    ).not.toBeInTheDocument();
  });

  it("keeps an open editor pinned to its exact base across a workspace refresh", () => {
    const { rerender } = renderReview();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Criteria — how the pool ranks",
      }),
    );
    let dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    fireEvent.change(within(dialog).getAllByLabelText("Readable label")[0]!, {
      target: { value: "Unsaved exact-base label" },
    });

    const current = workspace().currentVersion!;
    rerender(
      <StrategyReviewControls
        approvalIdempotencyKey="00000000-0000-4000-8000-000000000904"
        editIdempotencyKey="00000000-0000-4000-8000-000000000905"
        workspace={workspace({
          currentVersion: Object.freeze({
            ...current,
            contentChecksum: "e".repeat(64),
            id: "00000000-0000-4000-8000-000000000703",
            versionNumber: 4,
          }),
          strategy: Object.freeze({ id: ids.strategy, lockVersion: 5 }),
        })}
      />,
    );

    dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    expect(dialog).toHaveTextContent(
      "Changes are checked against the exact current Strategy v3.",
    );
    expect(within(dialog).getAllByLabelText("Readable label")[0]).toHaveValue(
      "Unsaved exact-base label",
    );
    const form = within(dialog)
      .getByRole("button", { name: "Save new version" })
      .closest("form");
    expect(hiddenValue(form!, "expectedCurrentVersionId")).toBe(
      ids.strategyVersion,
    );
    expect(hiddenValue(form!, "expectedRootLockVersion")).toBe("4");
    expect(hiddenValue(form!, "idempotencyKey")).toBe(ids.editKey);
  });

  it("uses the explicit two-block bundle when removing a hard exclusion", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    expect(dialog).toHaveTextContent("Filters and Criteria change together");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove hard exclusion" }),
    );
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Current AE title is no longer disqualifying" },
    });

    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeEnabled();
    const form = save.closest("form");
    const edit = JSON.parse(hiddenValue(form!, "editSnapshot"));
    expect(edit.changeKind).toBe("hard_exclusion_bundle");
    expect(edit.filters.hardConstraints).toEqual([]);
    expect(
      edit.criteria.items.some(
        (item: { effect: string }) => item.effect === "hard_exclude",
      ),
    ).toBe(false);
  });

  it("keeps comma-bearing set literals intact and requires both hard blocks to change", () => {
    renderReview();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    const value = within(dialog).getByRole("textbox", { name: "Value 1" });
    fireEvent.change(value, { target: { value: "Washington, D.C." } });
    fireEvent.blur(value);
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Use the exact disqualifying title literal" },
    });
    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeDisabled();

    const hardLabel = within(dialog)
      .getAllByLabelText("Readable label")
      .find(
        (input) =>
          (input as HTMLInputElement).value === "Current Account Executive",
      );
    expect(hardLabel).toBeDefined();
    fireEvent.change(hardLabel!, {
      target: { value: "Exact excluded current title" },
    });
    expect(save).toBeEnabled();
    const edit = JSON.parse(hiddenValue(save.closest("form")!, "editSnapshot"));
    expect(edit.filters.hardConstraints[0].values).toEqual([
      "Washington, D.C.",
    ]);
  });

  it("requires an explicit eligible leaf choice and exposes correlated context", () => {
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: correlatedContextContent(),
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    const promote = within(dialog).getByRole("button", {
      name: "Make hard exclusion",
    });
    const headcount = within(dialog).getByRole("checkbox", {
      name: /Make Current company headcount a mechanical exclusion/iu,
    });
    const title = within(dialog).getByRole("checkbox", {
      name: /Make Current title a mechanical exclusion/iu,
    });
    expect(promote).toBeDisabled();
    expect(headcount).toBeEnabled();
    expect(title).toBeDisabled();
    expect(dialog).toHaveTextContent(
      "Context only because an Any group makes this leaf optional.",
    );
    fireEvent.click(headcount);
    expect(promote).toBeEnabled();
    expect(dialog).toHaveTextContent("Draft after — exact Filter structure");
    fireEvent.click(promote);
    expect(dialog).toHaveTextContent("Finish the mechanical fields");
  });

  it("removes only the selected hard leaf's readable criterion after confirmation", () => {
    const confirm = vi.fn();
    vi.stubGlobal("confirm", confirm);
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: correlatedHardContent(["target_headcount", "target_titles"]),
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    const headcount = within(dialog).getByRole("checkbox", {
      name: /Make Current company headcount a mechanical exclusion/iu,
    });

    fireEvent.click(headcount);
    expect(headcount).toBeChecked();
    expect(confirm).toHaveBeenLastCalledWith(
      "Stop treating this leaf as a hard exclusion and remove its now-empty readable hard-exclude Criterion from the new version?",
    );

    fireEvent.click(headcount);
    expect(headcount).not.toBeChecked();
    expect(
      within(dialog).queryByDisplayValue("Reviewed company size"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByDisplayValue("Reviewed current titles"),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Narrow the reviewed correlated hard rule" },
    });

    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeEnabled();
    const edit = JSON.parse(hiddenValue(save.closest("form")!, "editSnapshot"));
    expect(
      edit.criteria.items.find(
        (item: { id: string }) => item.id === "require_target_titles",
      ).hardConstraintFilterIds,
    ).toEqual(["target_titles"]);
    expect(
      edit.criteria.items.some(
        (item: { id: string }) => item.id === "require_target_headcount",
      ),
    ).toBe(false);
  });

  it("confirms before demotion deletes readable hard criteria", () => {
    const confirm = vi.fn();
    vi.stubGlobal("confirm", confirm);
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: correlatedHardContent(["target_headcount"]),
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    const demote = within(dialog).getByRole("button", {
      name: "Move back to Filters",
    });

    fireEvent.click(demote);
    expect(demote).toBeInTheDocument();
    expect(confirm).toHaveBeenLastCalledWith(
      "Move this correlated group back to Filters and remove any readable hard-exclude Criterion left without a hard leaf?",
    );

    fireEvent.click(demote);
    expect(
      within(dialog).queryByRole("button", { name: "Move back to Filters" }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByDisplayValue("Reviewed company size"),
    ).not.toBeInTheDocument();
  });

  it("adds a new readable criterion without reassigning existing hard leaves", () => {
    const current = workspace().currentVersion!;
    renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: correlatedHardContent(["target_headcount"]),
        }),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    fireEvent.click(
      within(dialog).getByRole("checkbox", {
        name: /Make Current title a mechanical exclusion/iu,
      }),
    );

    expect(dialog).toHaveTextContent(
      "Selecting a new hard leaf adds a required readable hard-exclude Criterion below.",
    );
    const blankLabel = within(dialog)
      .getAllByLabelText("Readable label")
      .find((input) => (input as HTMLInputElement).value === "");
    const blankDescription = within(dialog)
      .getAllByLabelText("Description")
      .find((input) => (input as HTMLTextAreaElement).value === "");
    expect(blankLabel).toBeDefined();
    expect(blankDescription).toBeDefined();
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Add a separately reviewed title requirement" },
    });
    const save = within(dialog).getByRole("button", {
      name: "Save new version",
    });
    expect(save).toBeDisabled();

    fireEvent.change(blankLabel!, {
      target: { value: "Reviewed current titles" },
    });
    fireEvent.change(blankDescription!, {
      target: { value: "Require one of the reviewed current titles." },
    });
    expect(save).toBeEnabled();
    const edit = JSON.parse(hiddenValue(save.closest("form")!, "editSnapshot"));
    expect(
      edit.criteria.items.find(
        (item: { id: string }) => item.id === "require_target_headcount",
      ).hardConstraintFilterIds,
    ).toEqual(["target_headcount"]);
    expect(
      edit.criteria.items.some(
        (item: { hardConstraintFilterIds: string[] }) =>
          item.hardConstraintFilterIds.length === 1 &&
          item.hardConstraintFilterIds[0] === "target_titles",
      ),
    ).toBe(true);
  });

  it("keeps a newly selected coordinate center invalid until both values are entered", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add hard exclusion" }),
    );
    const kinds = within(dialog).getAllByLabelText("Condition type");
    fireEvent.change(kinds.at(-1)!, { target: { value: "radius" } });
    fireEvent.change(within(dialog).getByLabelText("Location input"), {
      target: { value: "coordinates" },
    });
    expect(within(dialog).getByLabelText("Latitude")).toHaveValue(null);
    expect(within(dialog).getByLabelText("Longitude")).toHaveValue(null);
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Add a reviewed geographic exclusion" },
    });
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();
  });

  it("keeps cleared integer and tenure values invalid instead of coercing them to zero", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Filters — who is in the pool",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Filters" });
    const kind = within(dialog)
      .getAllByLabelText("Condition type")
      .find((input) => (input as HTMLSelectElement).value === "integer_bound");
    expect(kind).toBeDefined();

    const people = within(dialog).getByLabelText("People");
    fireEvent.change(people, { target: { value: "" } });
    expect(people).toHaveValue(null);
    expect(people).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Keep the reviewed numeric constraint explicit" },
    });
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();

    fireEvent.change(kind!, { target: { value: "tenure_months" } });
    const months = within(dialog).getByLabelText("Months");
    fireEvent.change(months, { target: { value: "12" } });
    fireEvent.change(months, { target: { value: "" } });
    expect(months).toHaveValue(null);
    expect(months).toHaveAttribute("aria-invalid", "true");
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();
  });

  it("keeps a cleared radius invalid instead of coercing it to zero", () => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderReview();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit hard exclusions" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Edit hard exclusions",
    });
    const hardKind = within(dialog)
      .getAllByLabelText("Condition type")
      .find((input) => (input as HTMLSelectElement).value === "set");
    expect(hardKind).toBeDefined();
    fireEvent.change(hardKind!, { target: { value: "radius" } });
    fireEvent.change(within(dialog).getByLabelText("Location"), {
      target: { value: "Toronto, Ontario" },
    });
    const radius = within(dialog).getByLabelText("Radius in kilometres");
    fireEvent.change(radius, { target: { value: "" } });
    expect(radius).toHaveValue(null);
    expect(radius).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Keep the reviewed radius explicit" },
    });
    expect(
      within(dialog).getByRole("button", { name: "Save new version" }),
    ).toBeDisabled();
    expect(dialog).toHaveTextContent("Finish the mechanical fields");
  });

  it("requires explicit confirmation naming the exact version before approval", () => {
    renderReview();
    fireEvent.click(
      screen.getByRole("button", { name: "Approve Strategy v3" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Approve Strategy v3",
    });
    const submit = within(dialog).getByRole("button", {
      name: "Approve exact version",
    });
    expect(submit).toBeDisabled();
    fireEvent.click(
      within(dialog).getByLabelText(
        "I reviewed Filters and Criteria and approve exact Strategy v3.",
      ),
    );
    expect(submit).toBeEnabled();

    const form = submit.closest("form");
    expect(hiddenValue(form!, "reviewConfirmed")).toBe("true");
    expect(hiddenValue(form!, "expectedCurrentVersionId")).toBe(
      ids.strategyVersion,
    );
    expect(hiddenValue(form!, "idempotencyKey")).toBe(ids.approvalKey);
  });

  it("refreshes after a saved edit because its action does not revalidate the route", async () => {
    mocks.edit.mockResolvedValue({
      outcome: "created",
      status: "success",
      versionId: ids.strategyVersion,
      versionNumber: 4,
    });
    renderReview();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Criteria — how the pool ranks",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit Criteria" });
    fireEvent.change(within(dialog).getAllByLabelText("Readable label")[0]!, {
      target: { value: "Pipeline builder" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for this change"), {
      target: { value: "Clarifies the ranking signal" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save new version" }),
    );

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.edit).toHaveBeenCalledOnce();
  });

  it("refreshes after approval because its action does not revalidate the route", async () => {
    mocks.approve.mockResolvedValue({
      outcome: "created",
      status: "success",
      versionId: ids.strategyVersion,
      versionNumber: 3,
    });
    renderReview();
    fireEvent.click(
      screen.getByRole("button", { name: "Approve Strategy v3" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve Strategy v3" });
    fireEvent.click(
      within(dialog).getByLabelText(
        "I reviewed Filters and Criteria and approve exact Strategy v3.",
      ),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Approve exact version" }),
    );

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.approve).toHaveBeenCalledOnce();
  });

  it("keeps approval copy separate from execution readiness", () => {
    const current = workspace().currentVersion!;
    const approval = exactApproval();
    const { rerender } = renderReview(
      workspace({ latestApproval: approval, state: "approved" }),
    );
    expect(screen.getByText(/exact approved version/iu)).toBeInTheDocument();
    expect(screen.queryByText(/ready for sourcing/iu)).not.toBeInTheDocument();

    rerender(
      <StrategyReviewControls
        approvalIdempotencyKey={ids.approvalKey}
        editIdempotencyKey={ids.editKey}
        workspace={workspace({
          latestApproval: approval,
          role: Object.freeze({
            id: ids.role,
            status: "active",
            title: "Synthetic Role",
          }),
          state: "approved",
        })}
      />,
    );
    expect(screen.getByText(/exact approved version/iu)).toBeInTheDocument();
    expect(screen.queryByText(/ready for sourcing/iu)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /approve/iu }),
    ).not.toBeInTheDocument();
    expect(current.id).toBe(ids.strategyVersion);
  });

  it("describes legacy and stale review states without claiming they await approval", () => {
    const current = workspace().currentVersion!;
    const { rerender } = renderReview(
      workspace({
        currentVersion: Object.freeze({
          ...current,
          content: null,
          contentChecksum: null,
          criteriaSchemaVersion: null,
          filtersSchemaVersion: null,
          schemaVersion: 1,
        }),
        state: "stale",
      }),
    );
    expect(
      screen.getByText(/legacy Strategy version is read-only history/iu),
    ).toBeInTheDocument();

    rerender(
      <StrategyReviewControls
        approvalIdempotencyKey={ids.approvalKey}
        editIdempotencyKey={ids.editKey}
        workspace={workspace({
          latestApproval: exactApproval(),
          state: "stale",
        })}
      />,
    );
    expect(
      screen.getByText(/Editing and approval are unavailable/iu),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/until the exact current version is approved/iu),
    ).not.toBeInTheDocument();
  });

  it("does not claim an inactive unapproved Strategy is approved", () => {
    renderReview(
      workspace({
        company: Object.freeze({
          id: ids.company,
          name: "Synthetic Company",
          status: "archived",
        }),
        latestApproval: null,
        state: "unavailable",
        unavailableReason: "role_or_company_inactive",
      }),
    );

    expect(
      screen.getAllByText(/Editing and approval are unavailable/iu),
    ).toHaveLength(2);
    expect(
      screen.queryByText(/This exact Strategy is approved/iu),
    ).not.toBeInTheDocument();
  });
});
