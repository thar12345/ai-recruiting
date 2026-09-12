"use client";

import type { SourcingRunRouteProgress } from "@provena/contracts/browser";
import { useFormatter, useTranslations } from "next-intl";

const namedCompanyLimit = 5;

/**
 * The company-first half of one route: the frozen plan and, once resolved or
 * refused, the cohort's outcome and company names. Provider company
 * identities are never part of this read.
 */
export function SourcingRunRouteCohort({
  route,
}: Readonly<{ route: SourcingRunRouteProgress }>) {
  const t = useTranslations("Product.Role.sourcing.live.routes.cohort");
  const format = useFormatter();
  if (route.kind !== "company_cohort" || route.cohortPlan === null) return null;
  const plan = route.cohortPlan;
  const cohort = route.cohort;
  const named =
    cohort === null
      ? []
      : cohort.companies
          .slice(0, namedCompanyLimit)
          .map((company) => company.companyName ?? t("unnamedCompany"));
  const unnamedCount =
    cohort === null ? 0 : Math.max(0, cohort.companies.length - named.length);

  return (
    <div
      className="flex flex-col gap-0.5 type-caption text-muted-foreground"
      data-slot="sourcing-run-route-cohort"
    >
      <span>
        {plan.employment === "current"
          ? t("planCurrent", { limit: plan.companyLimit })
          : t("planRecentlyLeft", {
              limit: plan.companyLimit,
              months: plan.leftWithinMonths ?? 0,
            })}
      </span>
      {cohort === null ? (
        <span>{t("pending")}</span>
      ) : cohort.outcome === "resolved" ? (
        <span>
          {t("resolved", {
            count: cohort.companyCount,
            names: format.list(named, { type: "conjunction" }),
          })}
          {unnamedCount > 0 ? ` ${t("more", { count: unnamedCount })}` : null}
        </span>
      ) : cohort.outcome === "empty" ? (
        <span>{t("empty")}</span>
      ) : (
        <span>
          {cohort.outcome === "unknown" ? t("unknown") : t("refused")}{" "}
          {t(`refusalCodes.${refusalCode(cohort.refusalCode)}`)}
        </span>
      )}
    </div>
  );
}

const knownRefusalCodes = [
  "capability_disabled",
  "capability_unavailable",
  "company_cohort_budget_exhausted",
  "company_cohort_attempt_limit",
  "company_cohort_request_invalid",
  "provider_call_ambiguous",
] as const;

/** A provider error code outside the named refusals reads as one generic reason. */
function refusalCode(
  code: string | null,
): (typeof knownRefusalCodes)[number] | "provider" {
  return knownRefusalCodes.find((known) => known === code) ?? "provider";
}
