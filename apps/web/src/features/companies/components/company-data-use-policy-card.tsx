"use client";

import type { TrainingUse } from "@provena/domain";
import { CheckCircle2Icon, ShieldQuestionIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type {
  CompanyDataUsePolicyCardView,
  CompanyDataUsePolicyEntryView,
} from "@/features/companies/company-data-use-policy-data";
import { CompanyDataUsePolicyDialog } from "@/features/companies/components/company-data-use-policy-dialog";

export type CompanyDataUsePolicyCardProps = Readonly<{
  defaultOpen?: boolean;
  view: CompanyDataUsePolicyCardView;
}>;

function statusVariant(status: TrainingUse) {
  switch (status) {
    case "allowed":
      return "success" as const;
    case "denied":
      return "secondary" as const;
    case "unknown":
      return "warning" as const;
  }
}

/**
 * The Company's training data use: the policy in force, an explicit badge when
 * it is unknown (which is excluded, the same as having no policy), and the
 * append-only history behind it. The status is always a word, never colour
 * alone.
 */
export function CompanyDataUsePolicyCard({
  defaultOpen = false,
  view,
}: CompanyDataUsePolicyCardProps) {
  const t = useTranslations("Product.Company.dataUse");
  const format = useFormatter();
  const titleId = useId();
  const [recorded, setRecorded] = useState(false);
  const current = view.entries[0] ?? null;
  const status: TrainingUse = current?.trainingUse ?? "unknown";

  function entryDate(value: string) {
    return format.dateTime(new Date(value), "shortDate");
  }

  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardHeader>
        <CardTitle>
          <h2 id={titleId}>{t("title")}</h2>
        </CardTitle>
        <CardDescription>
          {t("description", { company: view.companyName })}
        </CardDescription>
        <CardAction>
          <CompanyDataUsePolicyDialog
            defaultOpen={defaultOpen}
            trigger={<Button size="sm" />}
            view={view}
            onRecorded={() => setRecorded(true)}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="type-label font-semibold">{t("current")}</span>
            <Badge variant={statusVariant(status)}>
              {t(`status.${status}`)}
            </Badge>
            {status === "unknown" ? (
              <Badge variant="outline">{t("excludedBadge")}</Badge>
            ) : null}
          </div>
          <p className="type-body text-muted-foreground">
            {t(`statusNote.${status}`)}
          </p>
        </div>

        {recorded ? (
          <Alert variant="success" role="status">
            <CheckCircle2Icon aria-hidden="true" />
            <AlertDescription>{t("record.success")}</AlertDescription>
          </Alert>
        ) : null}

        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="type-label font-semibold">{t("history.title")}</h3>
          {view.entries.length === 0 ? (
            <Empty className="border p-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShieldQuestionIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{t("history.empty.title")}</EmptyTitle>
                <EmptyDescription>
                  {t("history.empty.description")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ol className="flex min-w-0 flex-col gap-2">
              {view.entries.map((entry, index) => (
                <HistoryEntry
                  key={entry.policyId}
                  entry={entry}
                  inForce={index === 0}
                  formatDate={entryDate}
                />
              ))}
            </ol>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function HistoryEntry({
  entry,
  formatDate,
  inForce,
}: Readonly<{
  entry: CompanyDataUsePolicyEntryView;
  formatDate: (value: string) => string;
  inForce: boolean;
}>) {
  const t = useTranslations("Product.Company.dataUse");
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={statusVariant(entry.trainingUse)}>
          {t(`status.${entry.trainingUse}`)}
        </Badge>
        {inForce ? (
          <Badge variant="outline">{t("history.inForce")}</Badge>
        ) : null}
        <span className="type-body">
          {t("history.effective", { date: formatDate(entry.effectiveFrom) })}
        </span>
      </div>
      <p className="type-caption text-muted-foreground">
        {t(`basis.${entry.basisCode}`)}
      </p>
      <p className="type-caption text-muted-foreground">
        {t("history.recorded", {
          date: formatDate(entry.recordedAt),
          name: entry.recordedByDisplayName,
        })}
      </p>
      {entry.documentReference === null ? null : (
        <p className="type-caption break-words">
          {t("history.document", { reference: entry.documentReference })}
        </p>
      )}
      {entry.note === null ? null : (
        <p className="type-caption break-words whitespace-pre-line">
          {t("history.note", { note: entry.note })}
        </p>
      )}
    </li>
  );
}
