"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { OutreachInboxView } from "../sending-view-model";

export function ConnectedInboxRow({
  inbox,
  generatedAt,
}: Readonly<{ inbox: OutreachInboxView; generatedAt: string }>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  function readinessDescription() {
    if (inbox.sendable) return t("connectedInbox.readyDescription");
    switch (inbox.unusableReason) {
      case "account_unavailable":
      case "warmup_disabled":
        return t("connectedInbox.unavailable");
      case "provider_capacity_unknown":
        return t("connectedInbox.capacityUnknown");
      case "halted":
      case "warmup_paused":
        return t("connectedInbox.paused");
      case "retired":
        return t("connectedInbox.retired");
      case "warmup_failed":
        return t("connectedInbox.failed");
      case null:
        return inbox.identityStatus === "mismatch"
          ? t("inbox.gates.identityMismatch")
          : t("inbox.gates.identityPending");
    }
  }
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg bg-muted/50 p-3">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="type-label break-words">
            {t("inbox.sendsAs", { name: inbox.sendsAs, title: inbox.title })}
          </span>
          <span className="type-caption break-all text-muted-foreground">
            {inbox.email}
          </span>
        </div>
        {inbox.isCampaignInbox ? (
          <Badge variant="outline">{t("inbox.campaignInbox")}</Badge>
        ) : null}
        <Badge variant={inbox.sendable ? "success" : "warning"}>
          {inbox.sendable
            ? t("connectedInbox.ready")
            : t("connectedInbox.needsAttention")}
        </Badge>
      </div>
      <p className="type-body">{readinessDescription()}</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="type-label">{t("connectedInbox.connectionLabel")}</dt>
          <dd className="type-caption text-muted-foreground">
            {inbox.lastHealthSyncAt === null
              ? t("connectedInbox.notChecked")
              : t("connectedInbox.checked", {
                  ago: format.relativeTime(
                    new Date(inbox.lastHealthSyncAt),
                    new Date(generatedAt),
                  ),
                })}
          </dd>
        </div>
        <div>
          <dt className="type-label">{t("inbox.rampLabel")}</dt>
          <dd className="type-caption text-muted-foreground">
            {t("inbox.capValue", { count: inbox.effectiveDailyCap })}
          </dd>
        </div>
      </dl>
    </li>
  );
}
