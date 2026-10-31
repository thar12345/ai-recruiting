"use client";

import { CircleAlertIcon, ClipboardCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import {
  calibrationGivenSinceRead,
  calibrationRemaining,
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
  labelled,
  onLabelled,
  roleId,
  view,
}: Readonly<{
  asOfUtc: string;
  labelled: readonly string[];
  onLabelled: (sampleId: string) => void;
  roleId: string;
  view: SourcingCalibrationView;
}>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const remaining = calibrationRemaining(view, labelled);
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
          labelled:
            view.labelledByYouCount + calibrationGivenSinceRead(view, labelled),
          remaining,
        })}
      </p>
      <ul
        aria-label={t("list")}
        className="m-0 flex list-none flex-col gap-4 p-0"
      >
        {view.samples.map((sample) => (
          <li className="min-w-0" key={sample.sampleId}>
            <CalibrationSampleCard
              asOfUtc={asOfUtc}
              labelled={labelled.includes(sample.sampleId)}
              onLabelled={onLabelled}
              roleId={roleId}
              sample={sample}
            />
          </li>
        ))}
      </ul>
      {remaining === 0 &&
      view.samples.every((sample) => labelled.includes(sample.sampleId)) ? (
        <p className="text-sm" role="status">
          {t("empty.allLabelled.title")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * PRO-351, PRO-491. The Calibration card: up to five randomly sampled profiles
 * to label against the Role's criteria, in one column because it lives in the
 * chat list column. It says outright that labels never reach the pipeline. The
 * disclosure around it is its frame and names it. A failed read is drawn as
 * unavailable, never as an empty queue.
 */
export function CalibrationCard({
  data,
  labelled,
  onLabelled,
  roleId,
}: Readonly<{
  data: SourcingCalibrationData;
  /** The samples the Member has labelled since the page loaded. The frame
   * holds them, so closing and reopening the card does not offer them again. */
  labelled: readonly string[];
  onLabelled: (sampleId: string) => void;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.calibration");

  if (data.status === "hidden") return null;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-slot="calibration-card">
      <p className="type-caption text-muted-foreground">{t("description")}</p>
      {data.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("loadError.title")}</AlertTitle>
          <AlertDescription>{t("loadError.description")}</AlertDescription>
        </Alert>
      ) : (
        <CalibrationBody
          asOfUtc={data.asOfUtc}
          labelled={labelled}
          onLabelled={onLabelled}
          roleId={roleId}
          view={data.view}
        />
      )}
    </div>
  );
}
