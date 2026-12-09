import { useFormatter, useTranslations } from "next-intl";
import type { SourcingCompensationPolicy } from "@provena/contracts";

export function CompensationBudgetSummary({
  policy,
}: Readonly<{ policy: SourcingCompensationPolicy | null | undefined }>) {
  const t = useTranslations("Product.Compensation");
  const format = useFormatter();
  if (policy === null || policy === undefined) return null;
  const amount = (value: number, currency: string) =>
    format.number(value, {
      style: "currency",
      currency,
      currencyDisplay: "code",
      maximumFractionDigits: 0,
    });
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border p-3">
      <p className="type-body font-medium">{t("budgetTitle")}</p>
      <p className="type-caption text-muted-foreground">
        {t(`sources.${policy.source}`)}
      </p>
      {policy.budgets.map((budget) => (
        <p className="type-body" key={budget.basis}>
          {budget.min !== null && budget.max !== null
            ? t("budgetRange", {
                basis: t(`components.${budget.basis}`),
                min: amount(budget.min, budget.currency),
                max: amount(budget.max, budget.currency),
              })
            : budget.max !== null
              ? t("budgetCap", {
                  basis: t(`components.${budget.basis}`),
                  amount: amount(budget.max, budget.currency),
                })
              : t("budgetMinimum", {
                  basis: t(`components.${budget.basis}`),
                  amount: amount(budget.min ?? 0, budget.currency),
                })}
        </p>
      ))}
    </div>
  );
}
