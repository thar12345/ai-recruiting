import { useFormatter, useTranslations } from "next-intl";

import { V2Tag } from "../../kit/v2-tag";
import type { HomeAlert } from "../../sample-data/home";
import { sampleCompanies } from "../../sample-data/shared";
import { homeRoleLabel } from "../home-labels";
import { homeAlertHref, sortAlerts } from "../home-lists";
import type { HomeSectionStatus } from "../use-home-section";
import { HomeList, HomeListRow } from "./home-list";

/** The kit has no error tag, so it tints the outline tone with the error token. */
const errorTagClassName = "border-transparent bg-v2-error/10 text-v2-error";

const severityTones = {
  error: "outline",
  warning: "warning",
  info: "neutral",
} as const;

function companyName(companyId: string): string {
  return sampleCompanies.find(({ id }) => id === companyId)?.name ?? "";
}

function AlertRow({ alert }: Readonly<{ alert: HomeAlert }>) {
  const t = useTranslations("V2.Home.attention");
  const format = useFormatter();
  let title: string;
  let detail: string;

  switch (alert.kind) {
    case "connectorDisconnected":
      title = t("alerts.connectorDisconnected.title", {
        company: companyName(alert.companyId),
      });
      detail = t("alerts.connectorDisconnected.detail", {
        date: format.dateTime(new Date(alert.removedOn), "dayMonth"),
      });
      break;
    case "enrichmentFailed":
      title = t("alerts.enrichmentFailed.title");
      detail = t("alerts.enrichmentFailed.detail", {
        name: alert.candidateName,
      });
      break;
    case "sourcingPaused": {
      const { companyName: company, title: role } = homeRoleLabel(alert.roleId);

      title = t("alerts.sourcingPaused.title");
      detail = t("alerts.sourcingPaused.detail", {
        role,
        company,
        rounds: alert.rounds,
      });
      break;
    }
    case "bounceRising":
      title = t("alerts.bounceRising.title");
      detail = t("alerts.bounceRising.detail", {
        company: companyName(alert.companyId),
      });
      break;
    case "talentSignal":
      title = t("alerts.talentSignal.title", { company: alert.company });
      detail = t("alerts.talentSignal.detail", {
        from: alert.opennessFrom,
        to: alert.opennessTo,
        role: homeRoleLabel(alert.roleId).title,
      });
      break;
  }

  return (
    <HomeListRow
      href={homeAlertHref(alert)}
      title={title}
      detail={detail}
      tag={
        <V2Tag
          tone={severityTones[alert.severity]}
          className={alert.severity === "error" ? errorTagClassName : ""}
        >
          {t(`tags.${alert.severity}`)}
        </V2Tag>
      }
    />
  );
}

/** Alerts and errors, errors first. Dated tasks never appear here. */
export function HomeAttentionList({
  alerts,
  onRetry,
  status,
}: Readonly<{
  alerts: readonly HomeAlert[];
  onRetry: () => void;
  status: HomeSectionStatus;
}>) {
  const t = useTranslations("V2.Home.attention");

  return (
    <HomeList
      title={t("title")}
      countLabel={t("count", { count: alerts.length })}
      emptyLabel={t("empty")}
      rowCount={alerts.length}
      onRetry={onRetry}
      status={status}
    >
      {sortAlerts(alerts).map((alert) => (
        <AlertRow key={alert.id} alert={alert} />
      ))}
    </HomeList>
  );
}
