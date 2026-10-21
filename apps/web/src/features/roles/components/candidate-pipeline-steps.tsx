import { CheckIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import {
  type CandidatePipelineStep,
  type CandidatePipelineStepStatus,
} from "@/features/roles/candidate-detail-view-model";
import { candidatePipelineStateCopyKey } from "@/features/roles/role-candidates-view-model";
import { cn } from "@/lib/utils";

const markerClassName = {
  current: "bg-primary text-primary-foreground ring-4 ring-primary/20",
  done: "bg-secondary text-secondary-foreground",
  ended: "border border-destructive bg-destructive/10 text-destructive",
  skipped: "border border-dashed border-border bg-background",
  upcoming: "border border-border bg-background",
} as const satisfies Record<CandidatePipelineStepStatus, string>;

function StepMarker({
  status,
}: Readonly<{ status: CandidatePipelineStepStatus }>) {
  const t = useTranslations("Product.Role.candidates.detail.pipeline.marker");
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full",
        markerClassName[status],
      )}
    >
      {status === "done" ? (
        <CheckIcon aria-hidden="true" className="size-3" />
      ) : status === "ended" ? (
        <XIcon aria-hidden="true" className="size-3" />
      ) : status === "current" ? (
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-primary-foreground"
        />
      ) : null}
      <span className="sr-only">{t(status)}</span>
    </span>
  );
}

const labelClassName = {
  current: "font-semibold text-foreground",
  done: "text-foreground",
  ended: "font-semibold text-foreground",
  skipped: "text-muted-foreground",
  upcoming: "text-muted-foreground",
} as const satisfies Record<CandidatePipelineStepStatus, string>;

function PipelineStepItem({
  last,
  step,
}: Readonly<{ last: boolean; step: CandidatePipelineStep }>) {
  const t = useTranslations("Product.Role.candidates.detail.pipeline");
  const states = useTranslations("Product.Role.candidates.states");
  const spacing = last ? undefined : "pb-4";

  return (
    <li className="flex gap-3">
      <div className="flex flex-col items-center">
        <StepMarker status={step.status} />
        {last ? null : (
          <span aria-hidden="true" className="mt-1 w-px flex-1 bg-border" />
        )}
      </div>
      <p
        className={cn(
          "flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 pt-0.5",
          spacing,
          labelClassName[step.status],
        )}
      >
        {states(candidatePipelineStateCopyKey[step.state])}
        {step.status === "current" ? (
          <Badge aria-hidden="true" variant="info">
            {t("currentBadge")}
          </Badge>
        ) : null}
        {step.status === "ended" ? (
          <Badge aria-hidden="true" variant="destructive">
            {t("endedBadge")}
          </Badge>
        ) : null}
      </p>
    </li>
  );
}

/**
 * The candidacy's place in the pipeline as an ordered list: the steps done,
 * the current one and the ones still to come, or the steps done and the
 * ending that replaced the rest. Each marker says its status in text, so no
 * step is told apart by colour alone.
 */
export function CandidatePipelineSteps({
  steps,
}: Readonly<{ steps: readonly CandidatePipelineStep[] }>) {
  const t = useTranslations("Product.Role.candidates.detail.pipeline");

  return (
    <ol aria-label={t("stagesLabel")}>
      {steps.map((step, index) => (
        <PipelineStepItem
          key={step.state}
          last={index === steps.length - 1}
          step={step}
        />
      ))}
    </ol>
  );
}
