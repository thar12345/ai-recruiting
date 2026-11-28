import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
  V2TableCard,
} from "@/features/v2/kit/v2-table-card";

import {
  sampleCompanies,
  sampleRoles,
  type SampleRoleId,
} from "../../sample-data/shared";
import { sampleMetricsSummaries } from "../../sample-data/metrics";
import {
  costPerApproved,
  describeRate,
  summaryWindow,
  type MetricsAvailability,
  type MetricsWindow,
  type Rate,
} from "../metrics-figures";
import { useMetricsFormat } from "../use-metrics-format";
import { MetricsUnavailableValue } from "./metrics-unavailable";

/** One row for each role in scope, with the review and outcome columns each read on their own. */
export function MetricsRoleTable({
  availability,
  roleIds,
  window,
  windowLabel,
}: Readonly<{
  availability: MetricsAvailability;
  roleIds: readonly SampleRoleId[];
  window: MetricsWindow;
  windowLabel: string;
}>) {
  const t = useTranslations("V2.Metrics.byRole");
  const format = useMetricsFormat();

  function rateText(rate: Rate): string {
    return rate.kind === "rate"
      ? format.percent(rate.ratio)
      : t("tooFew", {
          numerator: rate.numerator,
          denominator: rate.denominator,
        });
  }

  const rows = roleIds.flatMap((roleId) => {
    const role = sampleRoles.find((candidate) => candidate.id === roleId);
    const company = sampleCompanies.find(
      (candidate) => candidate.id === role?.companyId,
    );
    if (role === undefined || company === undefined) return [];

    return [
      {
        id: roleId,
        label: t("roleAndCompany", { role: role.title, company: company.name }),
        summary: sampleMetricsSummaries[roleId][summaryWindow(window)],
      },
    ];
  });

  return (
    <V2TableCard
      title={t("title")}
      count={rows.length}
      action={
        <span className="type-v2-small text-v2-muted-foreground">
          {windowLabel}
        </span>
      }
    >
      <V2Table className="min-w-[64rem]">
        <V2TableHeader>
          <V2TableRow className="border-t">
            <V2TableHead>{t("columns.role")}</V2TableHead>
            <V2TableHead>{t("columns.decided")}</V2TableHead>
            <V2TableHead>{t("columns.approvalRate")}</V2TableHead>
            <V2TableHead>{t("columns.contacted")}</V2TableHead>
            <V2TableHead>{t("columns.replyRate")}</V2TableHead>
            <V2TableHead>{t("columns.toClient")}</V2TableHead>
            <V2TableHead>{t("columns.hires")}</V2TableHead>
            <V2TableHead>{t("columns.spend")}</V2TableHead>
            <V2TableHead>{t("columns.perApproval")}</V2TableHead>
          </V2TableRow>
        </V2TableHeader>
        <V2TableBody>
          {rows.map(({ id, label, summary }) => {
            const cost = costPerApproved(summary);

            return (
              <V2TableRow key={id}>
                <V2TableCell className="font-semibold">{label}</V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.review ? (
                    format.count(summary.decided)
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.review ? (
                    rateText(describeRate(summary.approved, summary.decided))
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.outcome ? (
                    format.count(summary.contacted)
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.outcome ? (
                    rateText(describeRate(summary.replied, summary.contacted))
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.outcome ? (
                    format.count(summary.sentToClient)
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.outcome ? (
                    format.count(summary.hired)
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {availability.outcome ? (
                    format.money(summary.spendCents)
                  ) : (
                    <MetricsUnavailableValue />
                  )}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {!availability.outcome ? (
                    <MetricsUnavailableValue />
                  ) : cost === null ? (
                    t("noApprovals")
                  ) : cost.fewApprovals ? (
                    t("fewApprovals", {
                      cost: format.money(cost.cents),
                      approved: cost.approvals,
                    })
                  ) : (
                    format.money(cost.cents)
                  )}
                </V2TableCell>
              </V2TableRow>
            );
          })}
        </V2TableBody>
      </V2Table>
    </V2TableCard>
  );
}
