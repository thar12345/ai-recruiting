"use client";

import { CheckCircle2Icon } from "lucide-react";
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
import { stageRoundKeyOf } from "@/features/autonomous-sourcing/autonomous-sourcing-stage-round";
import type { CompanyClientStageCardView } from "@/features/companies/company-client-stage-data";
import { CompanyClientStageDialog } from "@/features/companies/components/company-client-stage-dialog";

export type CompanyClientStageCardProps = Readonly<{
  defaultOpen?: boolean;
  view: CompanyClientStageCardView;
}>;

/**
 * The client Company's size and funding, which every company autonomous sourcing might search
 * is compared with. The state is always a word, never colour alone: known or not known, who
 * the figures came from, and how the newest read of them went. Roles of this Company run no
 * cycle until a headcount, a round or a total raised is known.
 */
export function CompanyClientStageCard({
  defaultOpen = false,
  view,
}: CompanyClientStageCardProps) {
  const t = useTranslations("Product.Company.clientStage");
  const rounds = useTranslations("Product.Common.fundingRounds");
  const format = useFormatter();
  const titleId = useId();
  const [saved, setSaved] = useState(false);
  const { capture, stage } = view;

  const unknown = t("unknown");
  const round = stage?.latestRound ?? null;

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
          <CompanyClientStageDialog
            defaultOpen={defaultOpen}
            onSaved={() => setSaved(true)}
            trigger={<Button size="sm" />}
            view={view}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={stage === null ? "warning" : "success"}>
            {stage === null ? t("status.unknown") : t("status.known")}
          </Badge>
          {stage === null ? null : (
            <Badge variant="outline">{t(`source.${stage.source}`)}</Badge>
          )}
        </div>
        {stage === null ? (
          <p className="type-body text-muted-foreground">{t("none")}</p>
        ) : (
          <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col">
              <dt className="type-label font-semibold">
                {t("fields.headcount")}
              </dt>
              <dd className="type-body">
                {stage.headcount === null
                  ? unknown
                  : format.number(stage.headcount)}
              </dd>
            </div>
            <div className="flex min-w-0 flex-col">
              <dt className="type-label font-semibold">{t("fields.growth")}</dt>
              <dd className="type-body">
                {stage.growthBasisPoints === null
                  ? unknown
                  : format.number(stage.growthBasisPoints / 10_000, "percent")}
              </dd>
            </div>
            <div className="flex min-w-0 flex-col">
              <dt className="type-label font-semibold">{t("fields.round")}</dt>
              <dd className="type-body">
                {round === null ? unknown : rounds(`${stageRoundKeyOf(round)}`)}
              </dd>
            </div>
            <div className="flex min-w-0 flex-col">
              <dt className="type-label font-semibold">
                {t("fields.funding")}
              </dt>
              <dd className="type-body">
                {stage.fundingTotalUsd === null
                  ? unknown
                  : format.number(stage.fundingTotalUsd, {
                      currency: "USD",
                      maximumFractionDigits: 0,
                      style: "currency",
                    })}
              </dd>
            </div>
            {stage.observedAt === null ? null : (
              <div className="flex min-w-0 flex-col">
                <dt className="type-label font-semibold">
                  {t("fields.observed")}
                </dt>
                <dd className="type-body">
                  {format.dateTime(new Date(stage.observedAt), "shortDate")}
                </dd>
              </div>
            )}
          </dl>
        )}

        {stage?.source === "member" ? (
          <p className="type-caption text-muted-foreground">
            {t("memberNote")}
          </p>
        ) : capture === null ? null : (
          <p
            className="type-caption text-muted-foreground"
            data-client-stage-capture={capture.status}
          >
            {t(`capture.${capture.status}`)}
          </p>
        )}

        {saved ? (
          <Alert variant="success" role="status">
            <CheckCircle2Icon aria-hidden="true" />
            <AlertDescription>{t("edit.success")}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
