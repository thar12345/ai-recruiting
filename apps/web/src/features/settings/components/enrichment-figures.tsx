import { useFormatter, useTranslations } from "next-intl";
import {
  projectEnrichmentVendorFigures,
  type EnrichmentConnectionSummary,
  type EnrichmentVendorRate,
} from "@provena/application";

function RateValue({
  rate,
  lockedAt,
}: Readonly<{ rate: EnrichmentVendorRate; lockedAt: string | null }>) {
  const t = useTranslations("Product.Settings.connections.crust.figures");
  const format = useFormatter();
  return (
    <>
      {rate.outcome === "not_yet"
        ? t("progress", { count: rate.progress })
        : t("rate", {
            percentage: format.number(rate.percentage / 100, "percent"),
            count: rate.numerator,
          })}
      {lockedAt === null ? null : (
        <span className="block">
          {t("locked", {
            date: format.dateTime(new Date(lockedAt), "shortDate"),
          })}
        </span>
      )}
    </>
  );
}

/** Read-only figures stay separate from connection health and the observed balance. */
export function EnrichmentFigures({
  figures,
}: Readonly<{ figures: EnrichmentConnectionSummary["figures"] }>) {
  const t = useTranslations("Product.Settings.connections.crust");
  const format = useFormatter();
  const view =
    figures.outcome === "available"
      ? projectEnrichmentVendorFigures(figures.operands)
      : { outcome: "unavailable" as const };
  if (view.outcome === "unavailable")
    return (
      <p className="text-sm text-muted-foreground">{t("figuresUnavailable")}</p>
    );
  if (view.outcome === "empty")
    return (
      <div className="min-w-0 space-y-2 text-sm wrap-anywhere text-muted-foreground">
        <p>{t("figures.empty")}</p>
        {view.counts.reuseCount === 0 &&
        view.counts.noCallFailureCount === 0 ? null : (
          <p>
            {t("figures.nonCallCounts", {
              reused: view.counts.reuseCount,
              failed: view.counts.noCallFailureCount,
            })}
          </p>
        )}
      </div>
    );
  const cost = view.creditsPerVerifiedEmail;
  return (
    <dl className="min-w-0 space-y-3 text-sm wrap-anywhere">
      <div className="space-y-1">
        <dt className="font-semibold">{t("figures.first100")}</dt>
        <dd className="text-muted-foreground">
          <RateValue rate={view.first100} lockedAt={view.first100LockedAt} />
        </dd>
      </div>
      <div className="space-y-1">
        <dt className="font-semibold">{t("figures.latest100")}</dt>
        <dd className="text-muted-foreground">
          <RateValue rate={view.latest100} lockedAt={null} />
        </dd>
      </div>
      <div className="space-y-1">
        <dt className="font-semibold">{t("figures.notCounted")}</dt>
        <dd className="text-muted-foreground">
          {t("figures.notCountedValue", {
            errors: view.counts.errorCount,
            ambiguous: view.counts.ambiguousCount,
            uncertain: view.counts.uncertainCount,
          })}
        </dd>
      </div>
      <div className="space-y-1">
        <dt className="font-semibold">{t("figures.creditsPerVerified")}</dt>
        <dd className="space-y-1 text-muted-foreground">
          <p>
            {cost.ratio === null
              ? t("figures.costNotYet")
              : t(
                  cost.complete
                    ? "figures.costRatio"
                    : "figures.knownCostRatio",
                  {
                    ratio: format.number(cost.ratio, {
                      maximumFractionDigits: 2,
                    }),
                  },
                )}
          </p>
          <p>
            {t(
              cost.complete
                ? "figures.costFraction"
                : "figures.knownCostFraction",
              {
                credits: cost.knownCredits,
                count: cost.verifiedPersonalAttemptCount,
              },
            )}
          </p>
          {cost.missingCreditCount === 0 ? null : (
            <p>
              {t("figures.missingCredits", { count: cost.missingCreditCount })}
            </p>
          )}
        </dd>
      </div>
      <div className="space-y-1">
        <dt className="font-semibold">{t("figures.otherWork")}</dt>
        <dd className="space-y-1 text-muted-foreground">
          <p>
            {t("figures.inProgress", { count: view.counts.inProgressCount })}
          </p>
          <p>
            {t("figures.nonCallCounts", {
              reused: view.counts.reuseCount,
              failed: view.counts.noCallFailureCount,
            })}
          </p>
        </dd>
      </div>
    </dl>
  );
}
