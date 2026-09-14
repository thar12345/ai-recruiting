"use client";

import { useState } from "react";
import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability";
import type { RoleMailboxHealthView } from "@/features/outreach/mailbox-health-data";
import { ResumeMailboxSendsControl } from "./resume-mailbox-sends-control";

export function MailboxHealth({
  block,
  runtimeAvailable = campaignReleaseRuntimeAvailable,
}: Readonly<{
  block: RoleMailboxHealthView;
  runtimeAvailable?: boolean;
}>) {
  const t = useTranslations("Product.Outreach.sending.health");
  const format = useFormatter();
  const [windowKind, setWindowKind] = useState<"sevenDay" | "allTime">(
    "sevenDay",
  );
  if (block.kind === "unavailable")
    return <p className="text-sm text-muted-foreground">{t("unavailable")}</p>;
  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="role-mailbox-health-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="role-mailbox-health-title" className="font-medium">
          {t("title")}
        </h3>
        <div role="group" aria-label={t("windowLabel")} className="flex gap-2">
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
      </div>
      {block.mailboxes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : null}
      {block.mailboxes.map((mailbox) => {
        const window = mailbox[windowKind];
        return (
          <article
            key={mailbox.sendingInboxId}
            className="rounded-lg border p-3"
          >
            <h4 className="font-medium wrap-anywhere">{mailbox.email}</h4>
            {mailbox.today.kind === "measured" ? (
              <p className="text-sm">
                <span>
                  {t("today", {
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
                {t("todayUnavailable")}
              </p>
            )}
            {window.kind === "measured" ? (
              <p className="text-sm">
                {t("rate", { rate: window.bounceRate, sent: window.sent })}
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
                <AlertDescription className="flex flex-col items-start gap-2">
                  <span>
                    {t("halted", {
                      email: mailbox.email,
                      rate: mailbox.halt.rate,
                      reason: t(`reasons.${mailbox.halt.reason}`),
                      sent: mailbox.halt.windowSent,
                      waiting: mailbox.waitingCandidateCount,
                    })}
                  </span>
                  <ResumeMailboxSendsControl
                    mailbox={mailbox.email}
                    roleId={block.roleId}
                    runtimeAvailable={runtimeAvailable}
                    sendingInboxId={mailbox.sendingInboxId}
                    waitingCandidateCount={mailbox.waitingCandidateCount}
                  />
                </AlertDescription>
              </Alert>
            ) : null}
          </article>
        );
      })}
      <p className="text-xs text-muted-foreground">
        {t("generatedAt", {
          date: format.dateTime(new Date(block.generatedAt), "shortDateTime"),
        })}
      </p>
    </section>
  );
}
