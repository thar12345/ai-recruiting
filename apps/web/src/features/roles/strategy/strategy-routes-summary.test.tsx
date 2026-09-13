import type {
  StrategyWorkspaceGenerationRoutePoolsSnapshot,
  StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import type { StrategyContentV3 } from "@provena/contracts/browser";
import { routedStrategyGenerationOutput } from "@provena/testkit";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { StrategyRoutesSummary } from "./strategy-routes-summary";

const versionId = "00000000-0000-4000-8000-000000000702";

function version(): StrategyWorkspaceVersionSnapshot {
  return Object.freeze({
    aiRun: null,
    companyBrainVersionId: "00000000-0000-4000-8000-000000000402",
    content: routedStrategyGenerationOutput(
      "Software Engineer",
      "Broad Engineer",
    ).content as unknown as StrategyContentV3,
    contentChecksum: "b".repeat(64),
    createdAt: new Date("2026-09-12T12:00:00.000Z"),
    creationChannel: "brain_generation",
    criteriaDisplayText: "Prioritize daily TypeScript practice.",
    criteriaSchemaVersion: 1,
    filtersDisplayText: "Current title is Software Engineer.",
    filtersSchemaVersion: 3,
    grounding: null,
    groundingChecksum: "c".repeat(64),
    id: versionId,
    initiatedByMemberId: null,
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
    parentVersionId: null,
    reason: null,
    roleBrainVersionId: "00000000-0000-4000-8000-000000000502",
    schemaVersion: 2,
    snapshotChecksum: "d".repeat(64),
    versionNumber: 3,
  });
}

const measuredAndUnmeasured: StrategyWorkspaceGenerationRoutePoolsSnapshot =
  Object.freeze({
    routes: Object.freeze([
      Object.freeze({
        band: "within_range" as const,
        poolState: "measured" as const,
        refinement: null,
        routeId: "core_titles",
        totalCount: 17_950,
      }),
      Object.freeze({
        band: null,
        poolState: "unmeasured" as const,
        refinement: null,
        routeId: "mover_titles",
        totalCount: null,
      }),
    ]),
    versionId,
  });

/** Route list items in order; a company-first route nests its own query list. */
function routeItems() {
  return within(screen.getAllByRole("list")[0]!).getAllByRole("listitem");
}

describe("StrategyRoutesSummary route shares", () => {
  function withRoutes(routes: unknown): StrategyWorkspaceVersionSnapshot {
    const base = version();
    const content = base.content as StrategyContentV3;
    return Object.freeze({
      ...base,
      content: {
        ...content,
        filters: { ...content.filters, routes },
      } as StrategyContentV3,
    });
  }

  it("warns when a ranked route's 100-profile window moves a large run off its share", () => {
    const routes = (version().content as StrategyContentV3).filters.routes!;
    renderWithIntl(
      <StrategyRoutesSummary
        version={withRoutes([
          {
            childId: routes[0]!.childId,
            intent: "Ranked engineers",
            kind: "ranked",
            query: "Software Engineer platform",
            share: 60,
          },
          { ...routes[1]!, share: 40 },
        ])}
      />,
    );
    const warning = screen.getByRole("alert");
    expect(warning).toHaveTextContent(
      "Some run sizes won’t follow these shares",
    );
    expect(warning).toHaveTextContent(
      "A 500-profile run would plan 100 and 400 profiles for shares of 60% and 40%, not the split by share alone, 300 and 200",
    );
  });

  it("shows no warning when every run size follows the shares", () => {
    renderWithIntl(<StrategyRoutesSummary version={version()} />);
    expect(
      document.querySelector('[data-slot="strategy-route-shares"]'),
    ).toBeNull();
  });
});

describe("StrategyRoutesSummary pool states", () => {
  it("names a measured route's pool and marks an unmeasured one", () => {
    renderWithIntl(
      <StrategyRoutesSummary
        routePools={measuredAndUnmeasured}
        version={version()}
      />,
    );
    const [core, mover] = routeItems();
    expect(core).toHaveTextContent(
      "Pool at generation: about 17,950 people, inside the 50 to 50,000 target.",
    );
    expect(mover).toHaveTextContent(
      "Pool not measured: generation saved this version before this route could be counted.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "1 route pool wasn’t measured",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Estimate the pool size before requesting a run.",
    );
  });

  it("explains a pool above the target without a warning when all are measured", () => {
    renderWithIntl(
      <StrategyRoutesSummary
        routePools={{
          routes: [
            measuredAndUnmeasured.routes[0]!,
            {
              band: "too_broad",
              poolState: "measured",
              refinement: null,
              routeId: "mover_titles",
              totalCount: 56_643,
            },
          ],
          versionId,
        }}
        version={version()}
      />,
    );
    expect(routeItems()[1]).toHaveTextContent(
      "about 56,643 people, above the 50,000 target",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the refused regeneration that kept a route out of range", () => {
    renderWithIntl(
      <StrategyRoutesSummary
        routePools={{
          routes: [
            measuredAndUnmeasured.routes[0]!,
            {
              band: "too_broad",
              poolState: "measured",
              refinement: {
                errorCode: "strategy_sources_invalid",
                outcome: "regeneration_refused",
                validationErrorCode: "strategy_anti_pattern_coverage_invalid",
              },
              routeId: "mover_titles",
              totalCount: 56_537,
            },
          ],
          versionId,
        }}
        version={version()}
      />,
    );
    const mover = routeItems()[1]!;
    expect(mover).toHaveTextContent(
      "about 56,537 people, above the 50,000 target",
    );
    expect(mover).toHaveTextContent(
      "Generation tried to bring this pool into the target range, but that regeneration was refused because a Role Brain anti-pattern wasn’t covered by a penalty or exclusion criterion, so this route was kept as measured.",
    );
    expect(routeItems()[0]).not.toHaveTextContent("regeneration was refused");
  });

  it("shows no pool state for another version or when none was recorded", () => {
    const { unmount } = renderWithIntl(
      <StrategyRoutesSummary
        routePools={{
          ...measuredAndUnmeasured,
          versionId: "00000000-0000-4000-8000-000000000999",
        }}
        version={version()}
      />,
    );
    expect(screen.queryByText(/Pool/u)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unmount();

    renderWithIntl(<StrategyRoutesSummary version={version()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText(/Pool/u)).not.toBeInTheDocument();
  });

  it("labels a company-first route's count as an upper bound", () => {
    const base = version();
    const content = base.content as StrategyContentV3;
    const routes = content.filters.routes!;
    const cohortVersion: StrategyWorkspaceVersionSnapshot = Object.freeze({
      ...base,
      content: {
        ...content,
        filters: {
          ...content.filters,
          routes: [
            routes[0]!,
            {
              childId: "mover_titles",
              companyQuery: {
                acquisitionStatus: null,
                companyDomains: [],
                companyLimit: 20,
                companyNames: [],
                headcountGrowth: null,
                headcountTotal: null,
                industries: ["Software Development"],
                lastFundraiseBeforeMonths: null,
              },
              employment: "recently_left",
              intent: "Left a software company",
              kind: "company_cohort",
              leftWithinMonths: 6,
              share: 40,
              sort: "recently_changed_jobs",
            },
          ],
        },
      } as StrategyContentV3,
    });
    renderWithIntl(
      <StrategyRoutesSummary
        routePools={{
          routes: [
            measuredAndUnmeasured.routes[0]!,
            {
              band: "too_broad",
              poolState: "measured",
              refinement: null,
              routeId: "mover_titles",
              totalCount: 80_000,
            },
          ],
          versionId,
        }}
        version={cohortVersion}
      />,
    );
    const cohort = routeItems()[1]!;
    expect(cohort).toHaveTextContent(
      "Pool at generation: at most 80,000 people, the person template before the company cohort (an upper bound).",
    );
    expect(cohort).not.toHaveTextContent("above the 50,000 target");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
