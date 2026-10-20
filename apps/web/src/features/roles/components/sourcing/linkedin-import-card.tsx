"use client";

import Link from "next/link";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon, LoaderCircleIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { LinkedInImportsData } from "@/features/roles/linkedin-import-data";
import {
  toLinkedInImportDisplays,
  type LinkedInImportDisplay,
  type LinkedInImportRowDisplay,
  type LinkedInImportTone,
} from "@/features/roles/linkedin-import-view-model";
import { cn } from "@/lib/utils";

import { LinkedInImportDialog } from "./linkedin-import-dialog";

const badgeVariants = {
  destructive: "destructive",
  info: "info",
  neutral: "secondary",
  success: "success",
  warning: "warning",
} as const satisfies Record<LinkedInImportTone, string>;

function ImportRow({ row }: Readonly<{ row: LinkedInImportRowDisplay }>) {
  const t = useTranslations("Product.Role.sourcing.linkedinImport");
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <div className="flex min-w-0 flex-1 basis-60 flex-col">
        <span className="truncate type-body font-medium">
          {row.fullName ?? row.profileAddress}
        </span>
        <span className="truncate type-caption text-muted-foreground">
          {row.fullName === null || row.headline === null
            ? row.profileAddress
            : t("card.rowHeadline", {
                address: row.profileAddress,
                headline: row.headline,
              })}
        </span>
      </div>
      <Badge variant={badgeVariants[row.tone]}>
        {row.detail.kind === "outcome" && row.detail.key === "processing" ? (
          <LoaderCircleIcon
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
            data-icon="inline-start"
          />
        ) : null}
        {row.detail.kind === "failure"
          ? t(`failed.${row.detail.key}`)
          : t(`outcome.${row.detail.key}`)}
      </Badge>
      {row.reviewHref === null ? null : (
        <Link
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
          href={row.reviewHref as Route}
        >
          {t("card.review")}
          <span className="sr-only">
            {t("card.reviewFor", { name: row.fullName ?? row.profileAddress })}
          </span>
        </Link>
      )}
    </li>
  );
}

function ImportSection({
  display,
  importActive,
  roleId,
}: Readonly<{
  display: LinkedInImportDisplay;
  importActive: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.linkedinImport");
  const format = useFormatter();
  return (
    <section
      aria-label={t("card.sectionLabel", { runNumber: display.runNumber })}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="type-card-title">{t("card.sourceLabel")}</h3>
        <p className="type-caption text-muted-foreground">
          {display.importedByName === null
            ? t("card.sourceNoName", { date: new Date(display.createdAt) })
            : t("card.source", {
                date: new Date(display.createdAt),
                name: display.importedByName,
              })}
        </p>
      </div>
      <p className="type-caption text-muted-foreground" role="status">
        {display.inFlight
          ? t("card.progress", {
              settled: display.settledCount,
              total: display.rowCount,
            })
          : t("card.summary", {
              alreadyInRole: display.summary.alreadyInRoleCount,
              failed: display.summary.failedCount,
              imported: display.summary.importedCount,
              suppressed: display.summary.suppressedCount,
            })}
      </p>
      <ul className="m-0 flex list-none flex-col divide-y p-0">
        {display.rows.map((row) => (
          <ImportRow key={row.rowNumber} row={row} />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {display.inFlight || display.retryUrls.length === 0 ? null : (
          <LinkedInImportDialog
            disabled={importActive}
            initialUrls={display.retryUrls}
            retryCount={display.retryUrls.length}
            roleId={roleId}
            threadId={display.strategyId}
          />
        )}
        {display.inFlight ? null : (
          <Link
            className={cn(buttonVariants({ size: "sm", variant: "ghost" }))}
            href={display.runHref as Route}
          >
            {t("card.openRun")}
            <span className="sr-only">
              {t("card.openRunFor", {
                date: format.dateTime(new Date(display.createdAt), "shortDate"),
              })}
            </span>
          </Link>
        )}
      </div>
    </section>
  );
}

/**
 * The Review step's record of every LinkedIn import: one section per import,
 * newest first, naming who ran it and when ("Manual LinkedIn import"), and one
 * line per URL with its outcome. A URL that failed can be sent again as a new
 * import carrying only the failed URLs; a person who already succeeded is
 * recognised and left as they are, so a retry never duplicates anyone.
 */
export function LinkedInImportCard({
  data,
  importActive,
  roleId,
}: Readonly<{
  data: LinkedInImportsData;
  importActive: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.linkedinImport");
  if (data.status === "not_found") return null;
  const displays =
    data.status === "ready"
      ? toLinkedInImportDisplays(roleId, data.imports)
      : [];
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("card.title")}</h2>
        </CardTitle>
        <CardDescription>{t("card.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6">
        {data.status === "unavailable" ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("card.unavailableTitle")}</AlertTitle>
            <AlertDescription>
              {t("card.unavailableDescription")}
            </AlertDescription>
          </Alert>
        ) : displays.length === 0 ? (
          <p className="type-body text-muted-foreground">{t("card.empty")}</p>
        ) : (
          displays.map((display) => (
            <ImportSection
              display={display}
              importActive={importActive}
              key={display.importId}
              roleId={roleId}
            />
          ))
        )}
      </CardContent>
    </Card>
  );
}
