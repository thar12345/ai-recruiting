import { useTranslations } from "next-intl";

import {
  candidateQuadrants,
  type SourcingRunResultsSummary,
} from "@provena/contracts/browser";

import { SourcingQuadrantBadge } from "@/features/roles/sourcing-results/sourcing-quadrant-badge";

type RoutePoolKind = SourcingRunResultsSummary["routePools"][number]["kind"];

const routeKindLabelKeys = {
  company_cohort: "routeKinds.company_cohort",
  filtered: "routeKinds.filtered",
  ranked: "routeKinds.ranked",
} as const satisfies Record<RoutePoolKind, string>;

/** Whole-Run quality totals; unavailable values are labelled, never zero. */
export function SourcingResultsSummaryCard({
  summary,
}: Readonly<{ summary: SourcingRunResultsSummary }>) {
  const t = useTranslations("Product.Role.sourcing.surface.summary");
  const items = [
    {
      key: "aggregatePoolSize",
      value:
        summary.aggregatePoolSize === null
          ? t("poolSizeUnavailable")
          : t("aggregatePoolSizeValue", {
              count: summary.aggregatePoolSize,
              routes: summary.routePools.length,
            }),
    },
    {
      key: "stage1EvidenceCoverage",
      value:
        summary.stage1MedianEvidenceCoverage === null
          ? t("stage1EvidenceCoverageUnavailable")
          : t("percentValue", {
              percent: Number(summary.stage1MedianEvidenceCoverage),
            }),
    },
    {
      key: "stage2EvidenceCoverage",
      value:
        summary.stage2MedianEvidenceCoverage === null
          ? t("stage2EvidenceCoverageUnavailable")
          : t("percentValue", {
              percent: Number(summary.stage2MedianEvidenceCoverage),
            }),
    },
    {
      key: "needsEnriched",
      value: t("needsEnrichedValue", {
        count: summary.needsEnrichedEvidenceCount,
        evaluated: summary.evaluatedCount,
      }),
    },
    {
      key: "enrichedProfiles",
      value: t("enrichedProfilesValue", {
        candidates: summary.candidateCount,
        count: summary.enrichedProfileCount,
      }),
    },
    {
      key: "stage2Scored",
      value: t("stage2ScoredValue", {
        count: summary.stage2ScoredCount,
        enriched: summary.enrichedProfileCount,
      }),
    },
    {
      key: "signals",
      value: t("signalsValue", {
        candidates: summary.candidateCount,
        computed: summary.signalsComputedCount,
      }),
    },
    {
      key: "signalCoverage",
      value:
        summary.medianSignalCoverageBp === null
          ? t("signalCoverageUnavailable")
          : t("percentValue", {
              percent: summary.medianSignalCoverageBp / 10_000,
            }),
    },
  ] as const;
  return (
    <section
      aria-labelledby="sourcing-results-summary-title"
      className="flex flex-col gap-3 rounded-lg border p-4"
      data-slot="sourcing-results-summary"
    >
      <h3 className="type-card-title" id="sourcing-results-summary-title">
        {t("title")}
      </h3>
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <div key={item.key}>
            <dt className="type-label">{t(item.key)}</dt>
            <dd className="text-sm">{item.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-2" data-slot="sourcing-route-pools">
        <p className="type-label" id="sourcing-results-route-pools">
          {t("routePools")}
        </p>
        {summary.routePools.length === 0 ? (
          <p className="type-caption text-muted-foreground">
            {t("routePoolsNone")}
          </p>
        ) : (
          <>
            <ul
              aria-labelledby="sourcing-results-route-pools"
              className="flex flex-col gap-1"
            >
              {summary.routePools.map((pool) => (
                <li
                  className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"
                  data-route-ordinal={pool.ordinal}
                  key={pool.ordinal}
                >
                  <span>
                    {t("routePoolLabel", {
                      intent: pool.intent ?? t("routePoolWholeStrategy"),
                      kind: t(routeKindLabelKeys[pool.kind]),
                      ordinal: pool.ordinal + 1,
                    })}
                  </span>
                  <span className="tabular-nums">
                    {pool.totalCount === null
                      ? t("routePoolUnavailable")
                      : t("poolSizeValue", { count: pool.totalCount })}
                  </span>
                  {pool.estimatedTotalCount === null ? null : (
                    <span className="w-full type-caption text-muted-foreground">
                      {pool.kind === "company_cohort"
                        ? t("routePoolUpperBound", {
                            count: pool.estimatedTotalCount,
                          })
                        : t("routePoolEstimate", {
                            count: pool.estimatedTotalCount,
                          })}
                    </span>
                  )}
                  {pool.release === null ? null : (
                    <span
                      className="w-full type-caption text-muted-foreground"
                      data-route-release={pool.release.reason}
                      data-zero-count-cause={
                        pool.release.zeroCountCause ?? undefined
                      }
                    >
                      {pool.release.zeroCountCause ===
                      "cohort_pool_below_minimum"
                        ? t("routePoolReleasedCohortBelowMinimum", {
                            cohort: pool.release.cohortPoolTotal ?? 0,
                          })
                        : pool.release.zeroCountCause ===
                            "template_excludes_cohort"
                          ? t("routePoolReleasedTemplateExcludesCohort", {
                              cohort: pool.release.cohortPoolTotal ?? 0,
                              count: pool.release.personPoolTotal ?? 0,
                            })
                          : pool.release.reason === "released_empty_cohort"
                            ? t("routePoolReleasedEmptyCohort")
                            : t("routePoolReleasedEmptyPool", {
                                count: pool.release.personPoolTotal ?? 0,
                              })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className="type-caption text-muted-foreground">
              {t("aggregatePoolSizeNote")}
            </p>
          </>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <p className="type-label">{t("quadrants")}</p>
        <ul className="flex flex-wrap gap-2">
          {candidateQuadrants.map((quadrant) => (
            <li className="flex items-center gap-1.5" key={quadrant}>
              <SourcingQuadrantBadge quadrant={quadrant} />
              <span className="text-sm">
                {t("quadrantCount", {
                  count: summary.quadrantCounts[quadrant],
                })}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
