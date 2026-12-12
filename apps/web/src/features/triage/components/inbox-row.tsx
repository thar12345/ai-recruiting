"use client";

import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { timeZone } from "@/i18n/config";
import { cn } from "@/lib/utils";

import { toTriageRelativeTime } from "../relative-time";
import { isTriageNameFragment, type TriageInboxRowView } from "../view-model";
import { TriageStatePillBadge } from "./state-pill";

/** TS9 reads the receiving mailbox by its local part, "to sarah@". */
function mailboxLocalPart(address: string): string {
  const at = address.indexOf("@");
  return at <= 0 ? address : address.slice(0, at + 1);
}

function RowName({ row }: Readonly<{ row: TriageInboxRowView }>) {
  const t = useTranslations("Product.Triage.list.row");
  const name = row.candidateName?.trim() ?? "";
  if (name.length === 0) {
    return row.senderAddress ?? t("unnamed");
  }
  return row.unmatched && isTriageNameFragment(name)
    ? t("unmatchedName", { name })
    : name;
}

function RowTime({
  activityAt,
  generatedAt,
}: Readonly<{ activityAt: string; generatedAt: string }>) {
  const t = useTranslations("Product.Triage.list");
  const format = useFormatter();
  const relative = toTriageRelativeTime(activityAt, generatedAt, timeZone);
  let text: string;
  switch (relative.kind) {
    case "now":
      text = t("time.now");
      break;
    case "minutes":
    case "hours":
      text = t(`time.${relative.kind}`, { count: relative.count });
      break;
    case "yesterday":
      text = t("time.yesterday");
      break;
    case "date":
      text = Number.isNaN(relative.at.getTime())
        ? ""
        : format.dateTime(relative.at, "dayMonth");
  }
  const at = new Date(activityAt);
  if (text === "" || Number.isNaN(at.getTime())) return null;
  return (
    <time dateTime={at.toISOString()} className="shrink-0">
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">
        {t("row.timeAccessible", {
          absolute: format.dateTime(at, "dayMonthTime"),
          relative: text,
        })}
      </span>
    </time>
  );
}

function SecondLine({ row }: Readonly<{ row: TriageInboxRowView }>) {
  const t = useTranslations("Product.Triage.list.row");
  const line = row.secondLine;
  switch (line.kind) {
    case "subject":
      return (
        <span className="min-w-0 truncate">
          {line.subject?.trim() ? line.subject : t("noSubject")}
        </span>
      );
    case "content_not_available":
      return (
        <span className="min-w-0 truncate text-muted-foreground">
          {t("contentNotAvailable")}
        </span>
      );
    case "snippet":
      return (
        <span className="min-w-0 truncate text-muted-foreground">
          {line.outbound
            ? t("youPrefix", { snippet: line.snippet })
            : line.snippet}
        </span>
      );
    case "empty":
      return null;
  }
}

export type InboxRowProps = Readonly<{
  generatedAt: string;
  href: Route;
  /** Pressing the row is an explicit open, even of the selected thread. */
  onOpen?: () => void;
  row: TriageInboxRowView;
  selected: boolean;
}>;

/**
 * §B: two lines, the whole row one control. Selection is the secondary fill
 * and `aria-current`; opening is navigation, so the URL keeps the selection
 * through a refresh and a reload.
 */
export function InboxRow({
  generatedAt,
  href,
  onOpen,
  row,
  selected,
}: InboxRowProps) {
  const t = useTranslations("Product.Triage.list.row");
  return (
    <Link
      href={href}
      {...(onOpen === undefined ? {} : { onClick: onOpen })}
      scroll={false}
      aria-current={selected ? "true" : undefined}
      data-triage-row={row.conversationId}
      className={cn(
        "grid min-w-0 gap-1 border-b px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
        selected
          ? "bg-secondary text-secondary-foreground"
          : "hover:bg-muted dark:hover:bg-muted/50",
      )}
    >
      <span className="flex min-w-0 items-center gap-2 type-body">
        {row.unread ? (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-primary"
          />
        ) : null}
        {row.unread ? <span className="sr-only">{t("unread")}</span> : null}{" "}
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            row.unread ? "font-semibold" : null,
          )}
        >
          <RowName row={row} />
        </span>{" "}
        {row.unmatched && row.receivingMailboxAddress !== null ? (
          <span className="max-w-40 shrink truncate type-caption text-muted-foreground">
            {t("unmatchedTo", {
              mailbox: mailboxLocalPart(row.receivingMailboxAddress),
            })}
          </span>
        ) : null}{" "}
        <span className="type-caption text-muted-foreground">
          <RowTime activityAt={row.lastActivityAt} generatedAt={generatedAt} />
        </span>
      </span>{" "}
      <span className="flex min-w-0 items-center gap-2 type-body">
        {row.channel === "linkedin" ? (
          <Badge variant="outline" className="shrink-0">
            {t("linkedin")}
          </Badge>
        ) : null}
        {row.pendingHistoricalReplyReview ? (
          <Badge variant="warning" className="shrink-0">
            {t("pendingHistoricalReview")}
          </Badge>
        ) : null}
        {row.pill === null ? null : (
          <TriageStatePillBadge pill={row.pill} className="shrink-0" />
        )}{" "}
        <SecondLine row={row} />
      </span>
    </Link>
  );
}
