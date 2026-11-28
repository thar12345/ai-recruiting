"use client";

import { useFormatter, useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";

import type {
  ConnectionStatus,
  SampleConnection,
  SampleSettings,
} from "../../sample-data/settings";
import { SectionPanel } from "./section-panel";
import { SectionUnavailable } from "./section-unavailable";

const statusTones = {
  connected: "positive",
  degraded: "warning",
  disconnected: "warning",
  pending: "neutral",
} as const satisfies Record<
  ConnectionStatus,
  "positive" | "warning" | "neutral"
>;

export function ConnectionsSection({
  section,
}: Readonly<{ section: SampleSettings["connections"] }>) {
  const t = useTranslations("Product.Settings.connections");
  const tSections = useTranslations("V2.Settings.sections");
  const tConnections = useTranslations("V2.Settings.connections");
  const format = useFormatter();

  function detail(item: SampleConnection): string {
    switch (item.status) {
      case "connected": {
        if (item.lastCheckedAt === undefined) return t("neverChecked");
        const date = new Date(item.lastCheckedAt);

        return item.channelCount === undefined
          ? t("lastChecked", { date: format.dateTime(date, "shortDateTime") })
          : tConnections("channelsChecked", {
              count: item.channelCount,
              date,
            });
      }
      case "degraded":
      case "disconnected":
        return `${t(`reasons.${item.reason ?? "unknown"}`)} ${t("notified")}`;
      case "pending":
        return t("notConfigured");
    }
  }

  return (
    <SectionPanel
      title={tSections("connections")}
      description={tConnections("description")}
    >
      {section.status === "unavailable" ? (
        <SectionUnavailable message={t("unavailable")} />
      ) : (
        <ul>
          {section.items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 border-t border-v2-border px-5 py-3.5"
            >
              <span className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
                <span className="font-semibold">{t(`${item.id}.name`)}</span>
                <span className="text-v2-muted-foreground">
                  {t(`${item.id}.description`)}
                </span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {detail(item)}
                </span>
              </span>
              <V2Tag tone={statusTones[item.status]}>
                {t(`statuses.${item.status}`)}
              </V2Tag>
            </li>
          ))}
        </ul>
      )}
    </SectionPanel>
  );
}
