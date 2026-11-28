"use client";

import { Minus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import { sampleCompanies } from "../../sample-data/shared";
import type { MailboxStatus, SampleSettings } from "../../sample-data/settings";
import { SectionPanel } from "./section-panel";
import { SectionUnavailable } from "./section-unavailable";

const statusTones = {
  ready: "positive",
  warming: "warning",
  notStarted: "neutral",
  paused: "warning",
  failed: "warning",
} as const satisfies Record<MailboxStatus, "positive" | "warning" | "neutral">;

function companyName(id: string): string {
  return sampleCompanies.find((company) => company.id === id)?.name ?? id;
}

export function SendingHealthSection({
  section,
}: Readonly<{ section: SampleSettings["sending"] }>) {
  const t = useTranslations("Product.Settings.connections");
  const tSending = useTranslations("V2.Settings.sending");
  const format = useFormatter();

  if (section.status === "unavailable") {
    return (
      <SectionPanel title={t("instantly.health.title")}>
        <SectionUnavailable message={tSending("unavailable")} />
      </SectionPanel>
    );
  }

  const started = section.mailboxes.filter(
    ({ status }) => status !== "notStarted",
  );
  const total = (pick: "released" | "sent" | "allowance") =>
    started.reduce((sum, mailbox) => sum + (mailbox[pick] ?? 0), 0);

  return (
    <SectionPanel title={t("instantly.health.title")}>
      <div className="-mt-1 flex flex-col gap-1.5 px-5 pb-4">
        {section.mailboxes.length === 0 ? null : (
          <p>
            {t("instantly.health.today", {
              released: total("released"),
              sent: total("sent"),
              mailboxCount: started.length,
              allowance: total("allowance"),
            })}
          </p>
        )}
        <p className="text-v2-muted-foreground">
          {t(`instantly.health.webhook.${section.webhook}`)}{" "}
          {tSending("haltNote")}
        </p>
      </div>
      {section.mailboxes.length === 0 ? (
        <div className="px-5 pb-5">
          <V2EmptyState title={t("instantly.health.empty")} />
        </div>
      ) : (
        <div
          role="region"
          aria-label={tSending("tableLabel")}
          tabIndex={0}
          className="relative overflow-x-auto border-t border-v2-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
        >
          <V2Table className="min-w-205">
            <V2TableHeader>
              <V2TableRow className="border-t-0">
                <V2TableHead>{tSending("columns.mailbox")}</V2TableHead>
                <V2TableHead>{tSending("columns.status")}</V2TableHead>
                <V2TableHead>{tSending("columns.today")}</V2TableHead>
                <V2TableHead>{tSending("columns.bounces")}</V2TableHead>
                <V2TableHead>{tSending("columns.client")}</V2TableHead>
              </V2TableRow>
            </V2TableHeader>
            <V2TableBody>
              {section.mailboxes.map((mailbox) => (
                <V2TableRow key={mailbox.address}>
                  <V2TableCell className="font-semibold wrap-anywhere">
                    {mailbox.address}
                  </V2TableCell>
                  <V2TableCell>
                    <V2Tag tone={statusTones[mailbox.status]}>
                      {t(`mailboxes.${mailbox.status}`)}
                    </V2Tag>
                  </V2TableCell>
                  <V2TableCell>
                    {mailbox.status === "notStarted"
                      ? tSending("notStartedDetail")
                      : tSending("mailboxToday", {
                          released: mailbox.released ?? 0,
                          allowance: mailbox.allowance ?? 0,
                          sent: mailbox.sent ?? 0,
                          rampDay: mailbox.rampDay ?? 0,
                        })}
                  </V2TableCell>
                  <V2TableCell>
                    {mailbox.bounceRate === null ? (
                      <>
                        <Minus aria-hidden="true" className="size-4" />
                        <span className="sr-only">{tSending("noBounces")}</span>
                      </>
                    ) : (
                      format.number(mailbox.bounceRate, "percent")
                    )}
                  </V2TableCell>
                  <V2TableCell className="text-v2-muted-foreground">
                    {companyName(mailbox.companyId)}
                  </V2TableCell>
                </V2TableRow>
              ))}
            </V2TableBody>
          </V2Table>
        </div>
      )}
    </SectionPanel>
  );
}
