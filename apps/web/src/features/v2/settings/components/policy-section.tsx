"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { PolicyValue, SampleSettings } from "../../sample-data/settings";
import { SectionPanel } from "./section-panel";
import { SectionUnavailable } from "./section-unavailable";

export function PolicySection({
  section,
}: Readonly<{ section: SampleSettings["policy"] }>) {
  const t = useTranslations("V2.Settings.policy");
  const tSections = useTranslations("V2.Settings.sections");
  const tUnavailable = useTranslations(
    "Product.AutonomousSourcing.settings.unavailable",
  );
  const format = useFormatter();

  function usd(amount: number): string {
    return format.number(amount, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    });
  }

  function formatValue({ amount, kind }: PolicyValue): string {
    switch (kind) {
      case "usd":
        return usd(amount);
      case "usdPerDay":
        return t("values.perDay", { amount: usd(amount) });
      case "count":
        return format.number(amount, "integer");
      case "percent":
        return format.number(amount, "wholePercent");
      case "days":
        return t("values.days", { count: amount });
    }
  }

  return (
    <SectionPanel title={tSections("policy")} description={t("description")}>
      {section.status === "unavailable" ? (
        <SectionUnavailable
          title={tUnavailable("title")}
          message={tUnavailable("description")}
        />
      ) : (
        <>
          <dl className="px-5">
            {section.rows.map((row) => (
              <div
                key={row.id}
                className="grid gap-x-4 gap-y-0.5 border-t border-v2-border py-2.5 sm:grid-cols-3"
              >
                <dt>{t(`rows.${row.id}`)}</dt>
                <dd className="font-semibold">{formatValue(row.value)}</dd>
                <dd className="text-v2-muted-foreground">
                  {t(`scopes.${row.scope}`)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="px-5 py-4 type-v2-small text-v2-muted-foreground">
            {t("version", {
              version: section.version,
              date: new Date(section.changedAt),
              name: section.changedBy,
            })}
          </p>
        </>
      )}
    </SectionPanel>
  );
}
