import { useTranslations } from "next-intl";

import {
  candidateQuadrants,
  type SourcingRunResultsSummary,
} from "@provena/contracts/browser";

import { SourcingQuadrantBadge } from "@/features/roles/sourcing-results/sourcing-quadrant-badge";

/** Whole-Run quality totals; unavailable values are labelled, never zero. */
export function SourcingResultsSummaryCard({
  summary,
}: Readonly<{ summary: SourcingRunResultsSummary }>) {
  const t = useTranslations("Product.Role.sourcing.surface.summary");
  const items = [
    {
      key: "poolSize",
      value:
        summary.poolSize === null
          ? t("poolSizeUnavailable")
          : t("poolSizeValue", { count: summary.poolSize }),
    },
    {
      key: "evidenceCoverage",
      value:
        summary.medianEvidenceCoverage === null
          ? t("evidenceCoverageUnavailable")
          : t("percentValue", {
              percent: Number(summary.medianEvidenceCoverage),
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
      key: "enriched",
      value: t("enrichedValue", {
        count: summary.enrichedCount,
        evaluated: summary.evaluatedCount,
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
