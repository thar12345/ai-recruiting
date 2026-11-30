"use client";

import { useFormatter, useTranslations } from "next-intl";
import { compareCompensation } from "@provena/domain";
import type { CandidateCompensation } from "@provena/contracts";
import { Button } from "@/components/ui/button";

import type {
  CandidateCompensationView,
  SourcingCompensationBudgetView,
} from "@/features/roles/compensation-contract";

const compensationComponents = ["total", "base", "bonus", "equity"] as const;

export function CandidateCompensationCard({
  value,
  budget,
  onRefresh,
  refreshing = false,
  refreshFailed = false,
  refreshDisabled = false,
}: Readonly<{
  value: CandidateCompensationView | null | undefined;
  budget?: SourcingCompensationBudgetView | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshFailed?: boolean;
  refreshDisabled?: boolean;
}>) {
  const t = useTranslations("Product.Compensation");
  const format = useFormatter();
  const estimate = value?.status === "estimated" ? value.estimate : null;
  const money = (amount: number) =>
    format.number(amount, {
      style: "currency",
      currency: estimate?.currency ?? "USD",
      currencyDisplay: "code",
      maximumFractionDigits: 0,
    });
  const amount = (component: CandidateCompensation["base"]) =>
    component.status === "estimated"
      ? t("range", {
          min: money(component.range.min),
          max: money(component.range.max),
        })
      : t("unknown");

  return (
    <div
      aria-label={t("title")}
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
      role="group"
    >
      <h3 className="type-body font-semibold">{t("title")}</h3>
      {estimate === null ? (
        <p className="type-body text-muted-foreground">
          {value?.status === "pending" ? t("pending") : t("unavailable")}
        </p>
      ) : (
        <>
          <p className="type-body text-muted-foreground">
            {t("role", {
              title: estimate.currentRole.title,
              employer: estimate.currentRole.employer,
            })}
          </p>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {compensationComponents.map((basis) => {
              const component = estimate[basis];
              return (
                <div className="flex flex-col gap-1" key={basis}>
                  <dt className="type-body text-muted-foreground">
                    {t(`components.${basis}`)}
                  </dt>
                  <dd className="type-body font-medium">{amount(component)}</dd>
                  {component.status === "estimated" ? (
                    <dd className="type-caption text-muted-foreground">
                      {t("confidence", { score: component.confidence })}{" "}
                      {t(`confidenceReasons.${component.confidenceReason}`)}
                    </dd>
                  ) : null}
                </div>
              );
            })}
          </dl>
          {budget?.budgets.map((limit) => {
            const component = estimate[limit.basis];
            const comparison = compareCompensation(
              component.status === "estimated"
                ? {
                    ...component,
                    basis: limit.basis,
                    currency: estimate.currency,
                  }
                : null,
              limit,
            );
            return (
              <p className="type-body" key={limit.basis}>
                {t(`comparison.${comparison.status}`, {
                  basis: t(`components.${limit.basis}`),
                })}
              </p>
            );
          })}
          <p className="type-caption text-muted-foreground">
            {t("estimateHint")}
          </p>
        </>
      )}
      {onRefresh === undefined ? null : (
        <Button
          className="self-start"
          disabled={refreshing || refreshDisabled}
          onClick={onRefresh}
          size="sm"
          type="button"
          variant="outline"
        >
          {refreshing ? t("refreshing") : t("refresh")}
        </Button>
      )}
      {refreshFailed ? (
        <p className="type-body text-muted-foreground" role="alert">
          {t("refreshFailed")}
        </p>
      ) : null}
    </div>
  );
}
