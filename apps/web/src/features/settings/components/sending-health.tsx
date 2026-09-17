"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { SettingsConnectionView } from "@/features/settings/settings-connection-data";
import type { SettingsSendingHealthView } from "@/features/settings/settings-sending-health-data";
import { triageHref } from "@/features/triage/triage-search-params";

type WindowKind = "allTime" | "sevenDay";

/** Every unmatched reply across Roles, so the link widens Triage to All roles. */
const unmatchedTriageHref = triageHref({
  scope: "all_roles",
  tab: "unmatched",
});

function UnmatchedReplies({
  count,
  triageInboxEnabled,
}: Readonly<{ count: number; triageInboxEnabled: boolean }>) {
  const t = useTranslations("Product.Settings.connections.instantly.health");
  if (count === 0) return null;
  return triageInboxEnabled ? (
    <p className="text-sm">
      <Link
        href={unmatchedTriageHref}
        className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
      >
        {t("unmatchedTriage", { count })}
      </Link>
    </p>
  ) : (
    <p className="text-sm">{t("unmatched", { count })}</p>
  );
}

export function SendingHealth({
  connection,
  health,
  triageInboxEnabled = false,
}: Readonly<{
  connection: SettingsConnectionView | null;
  health: SettingsSendingHealthView;
  /** Open, the unmatched count links to Triage; closed, today's copy stays. */
  triageInboxEnabled?: boolean;
}>) {
  const t = useTranslations("Product.Settings.connections.instantly.health");
  const format = useFormatter();
  const [windowKind, setWindowKind] = useState<WindowKind>("sevenDay");
  const webhookCopy =
    connection === null
      ? t("webhook.unknown")
      : t(`webhook.${connection.webhookState}`);

  if (health.kind === "unavailable") {
    return (
      <section
        className="flex flex-col gap-3"
        aria-labelledby="sending-health-title"
      >
        <h2
          id="sending-health-title"
          className="font-heading type-section-title font-semibold"
        >
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{webhookCopy}</p>
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>{t("unavailable")}</AlertDescription>
        </Alert>
        {connection === null ? null : (
          <UnmatchedReplies
            count={connection.globalUnmatchedReplyCount}
            triageInboxEnabled={triageInboxEnabled}
          />
        )}
      </section>
    );
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-labelledby="sending-health-title"
    >
      <h2
        id="sending-health-title"
        className="font-heading type-section-title font-semibold"
      >
        {t("title")}
      </h2>
      <p className="text-sm text-muted-foreground">{webhookCopy}</p>
      {health.today.kind === "unknown" ? (
        <p className="text-sm text-muted-foreground">{t("todayUnavailable")}</p>
      ) : (
        <p className="text-sm">
          <span>
            {t("today", {
              allowance: health.today.allowance,
              released: health.today.released,
              sent: health.today.sent,
              mailboxCount: health.today.mailboxCount,
            })}
          </span>
          {health.today.carriedOver > 0 ? (
            <span className="ms-1">
              {t("carriedOver", { count: health.today.carriedOver })}
            </span>
          ) : null}
          {health.today.over ? <span className="ms-1">{t("over")}</span> : null}
        </p>
      )}
      <div className="flex gap-2" role="group" aria-label={t("windowLabel")}>
        <Button
          size="sm"
          type="button"
          variant={windowKind === "sevenDay" ? "secondary" : "outline"}
          aria-pressed={windowKind === "sevenDay"}
          onClick={() => setWindowKind("sevenDay")}
        >
          {t("sevenDays")}
        </Button>
        <Button
          size="sm"
          type="button"
          variant={windowKind === "allTime" ? "secondary" : "outline"}
          aria-pressed={windowKind === "allTime"}
          onClick={() => setWindowKind("allTime")}
        >
          {t("allTime")}
        </Button>
      </div>
      {health.mailboxes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : null}
      <div className="flex flex-col gap-3" aria-live="polite">
        {health.mailboxes.map((mailbox) => {
          const window = mailbox[windowKind];
          return (
            <article
              key={mailbox.sendingInboxId}
              className="min-w-0 rounded-lg border p-3 wrap-anywhere"
            >
              <h3 className="font-medium">{mailbox.email}</h3>
              {mailbox.today.kind === "measured" ? (
                <p className="text-sm">
                  <span>
                    {t("mailboxToday", {
                      allowance: mailbox.today.allowance,
                      released: mailbox.today.released,
                      sent: mailbox.today.sent,
                      rampDay: mailbox.today.rampDay,
                    })}
                  </span>
                  {mailbox.today.carriedOver > 0 ? (
                    <span className="ms-1">
                      {t("carriedOver", {
                        count: mailbox.today.carriedOver,
                      })}
                    </span>
                  ) : null}
                  {mailbox.today.over ? (
                    <span className="ms-1">{t("over")}</span>
                  ) : null}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("mailboxTodayUnavailable")}
                </p>
              )}
              {window.kind === "measured" ? (
                <p className="text-sm">
                  {t("bounceRate", {
                    rate: window.bounceRate,
                    bounced: window.bounced,
                    sent: window.sent,
                  })}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("rateUnavailable")}
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                {t("complaintsUnavailable")}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("limits", {
                  bounce: mailbox.bounceRateThreshold,
                  complaint: mailbox.complaintRateThreshold,
                  minimum: mailbox.minimumWindowSends,
                })}
              </p>
              {mailbox.halt.kind === "halted" ? (
                <Alert variant="warning" className="mt-2">
                  <TriangleAlertIcon />
                  <AlertDescription>
                    {t("halted", {
                      email: mailbox.email,
                      rate: mailbox.halt.rate,
                      sent: mailbox.halt.windowSent,
                      threshold:
                        mailbox.halt.reason === "bounce_rate"
                          ? mailbox.bounceRateThreshold
                          : mailbox.complaintRateThreshold,
                      waiting: mailbox.waitingCandidateCount,
                    })}
                  </AlertDescription>
                </Alert>
              ) : null}
            </article>
          );
        })}
      </div>
      {connection === null ? null : (
        <UnmatchedReplies
          count={connection.globalUnmatchedReplyCount}
          triageInboxEnabled={triageInboxEnabled}
        />
      )}
      {health.operatorAttentionCount > 0 ? (
        <p className="text-sm">
          {t("operator", { count: health.operatorAttentionCount })}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t("generatedAt", {
          date: format.dateTime(new Date(health.generatedAt), "shortDateTime"),
        })}
      </p>
    </section>
  );
}
