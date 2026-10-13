"use client";

import { useId, useState } from "react";

import { CircleAlertIcon, ClipboardCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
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
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import {
  sourcingCalibrationEmptyState,
  type SourcingCalibrationView,
} from "@/features/roles/sourcing-calibration-view-model";

import { CalibrationSampleCard } from "./calibration-sample-card";

function CalibrationEmpty({
  description,
  title,
}: Readonly<{ description: string; title: string }>) {
  return (
    <Empty className="min-h-36 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ClipboardCheckIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function CalibrationBody({
  asOfUtc,
  roleId,
  view,
}: Readonly<{
  asOfUtc: string;
  roleId: string;
  view: SourcingCalibrationView;
}>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const [labelled, setLabelled] = useState<readonly string[]>([]);
  const remaining = Math.max(0, view.remainingCount - labelled.length);
  const empty = sourcingCalibrationEmptyState(view);

  if (empty === "not_labellable") {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("notLabellable.title")}</AlertTitle>
        <AlertDescription>
          {view.roleActive
            ? t("notLabellable.brainNotApproved")
            : t("notLabellable.roleInactive")}
        </AlertDescription>
      </Alert>
    );
  }
  if (empty === "no_samples") {
    return (
      <CalibrationEmpty
        description={t("empty.noSamples.description")}
        title={t("empty.noSamples.title")}
      />
    );
  }
  if (empty === "all_labelled") {
    return (
      <CalibrationEmpty
        description={t("empty.allLabelled.description")}
        title={t("empty.allLabelled.title")}
      />
    );
  }
  if (empty === "unavailable") {
    return (
      <CalibrationEmpty
        description={t("empty.unavailable.description")}
        title={t("empty.unavailable.title")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="type-caption text-muted-foreground">
        {t("counts", {
          labelled: view.labelledByYouCount + labelled.length,
          remaining,
        })}
      </p>
      <ul
        aria-label={t("list")}
        className="grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
      >
        {view.samples.map((sample) => (
          <li className="min-w-0" key={sample.sampleId}>
            <CalibrationSampleCard
              asOfUtc={asOfUtc}
              onLabelled={(sampleId) =>
                setLabelled((previous) =>
                  previous.includes(sampleId)
                    ? previous
                    : [...previous, sampleId],
                )
              }
              roleId={roleId}
              sample={sample}
            />
          </li>
        ))}
      </ul>
      {remaining === 0 ? (
        <p className="text-sm" role="status">
          {t("empty.allLabelled.title")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * PRO-351. The Calibration card on the Sourcing tab: up to five randomly
 * sampled profiles to label against the Role's criteria. It says outright that
 * labels never reach the pipeline. A failed read is drawn as unavailable, never
 * as an empty queue.
 */
export function CalibrationCard({
  data,
  roleId,
}: Readonly<{ data: SourcingCalibrationData; roleId: string }>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const headingId = useId();

  if (data.status === "hidden") return null;

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="type-section-title">
            <h2 id={headingId}>{t("title")}</h2>
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent>
          {data.status === "unavailable" ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{t("loadError.title")}</AlertTitle>
              <AlertDescription>{t("loadError.description")}</AlertDescription>
            </Alert>
          ) : (
            <CalibrationBody
              asOfUtc={data.asOfUtc}
              roleId={roleId}
              view={data.view}
            />
          )}
        </CardContent>
      </Card>
    </section>
  );
}
