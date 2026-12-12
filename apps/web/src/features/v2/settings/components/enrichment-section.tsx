"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { SampleSettings } from "../../sample-data/settings";
import { SectionPanel } from "./section-panel";
import { SectionUnavailable } from "./section-unavailable";

function Figure({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl bg-v2-subtle px-3.5 py-3">
      <dt className="type-v2-small text-v2-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

export function EnrichmentSection({
  section,
}: Readonly<{ section: SampleSettings["enrichment"] }>) {
  const t = useTranslations("V2.Settings.enrichment");
  const tSections = useTranslations("V2.Settings.sections");
  const tCrust = useTranslations("Product.Settings.connections.crust");
  const format = useFormatter();

  if (section.status === "unavailable") {
    return (
      <SectionPanel
        title={tSections("enrichment")}
        description={t("description")}
      >
        <SectionUnavailable message={tCrust("figuresUnavailable")} />
      </SectionPanel>
    );
  }

  const { credits } = section;
  const creditsValue =
    credits.kind === "reported"
      ? format.number(credits.remaining, "integer")
      : credits.kind === "notReported"
        ? tCrust("creditsNotReported")
        : tCrust("creditsUnavailable");

  return (
    <SectionPanel
      title={tSections("enrichment")}
      description={t("description")}
    >
      <dl className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
        <Figure
          label={t("lookups")}
          value={format.number(section.lookupsThisMonth, "integer")}
        />
        <Figure
          label={t("verified")}
          value={t("verifiedValue", {
            verified: section.verifiedEmails,
            lookups: section.lookupsThisMonth,
            rate: format.number(
              section.lookupsThisMonth === 0
                ? 0
                : section.verifiedEmails / section.lookupsThisMonth,
              "wholePercent",
            ),
          })}
        />
        <Figure
          label={t("reused")}
          value={format.number(section.reusedLast90Days, "integer")}
        />
        <Figure label={t("credits")} value={creditsValue} />
      </dl>
    </SectionPanel>
  );
}
