import { useTranslations } from "next-intl";

import { V2SectionCard } from "@/features/v2/kit/v2-section-card";
import { cn } from "@/lib/utils";

import type { SampleMetricsTotals } from "../../sample-data/metrics";
import {
  pipelineStepRead,
  pipelineSteps,
  type MetricsAvailability,
  type PipelineStep,
} from "../metrics-figures";
import { useMetricsFormat } from "../use-metrics-format";

function fillClassName(step: Pick<PipelineStep, "key">): string {
  return cn(
    "block h-full min-w-[3px] rounded-md",
    pipelineStepRead(step.key) === "outcome"
      ? "bg-v2-accent/60"
      : "bg-v2-accent",
  );
}

function stepAvailable(
  step: Pick<PipelineStep, "key">,
  availability: MetricsAvailability,
): boolean {
  return pipelineStepRead(step.key) === "review"
    ? availability.review
    : availability.outcome;
}

/** Found to hired in eleven steps, each with its share of the step before. */
export function MetricsPipeline({
  availability,
  scopeLabel,
  totals,
  windowLabel,
}: Readonly<{
  availability: MetricsAvailability;
  scopeLabel: string;
  totals: SampleMetricsTotals;
  windowLabel: string;
}>) {
  const t = useTranslations("V2.Metrics.pipeline");
  const unavailable = useTranslations("V2.Metrics.unavailable");
  const format = useMetricsFormat();
  const steps = pipelineSteps(totals);
  const widest = Math.max(1, steps[0]?.count ?? 1);

  return (
    <V2SectionCard
      title={t("title")}
      action={
        <span className="type-v2-small text-v2-muted-foreground">
          {t("scope", { scope: scopeLabel, window: windowLabel })}
        </span>
      }
    >
      <ol className="flex flex-col gap-3 px-5 pb-5 sm:gap-2">
        {steps.map((step, index) => {
          const available = stepAvailable(step, availability);
          const previous = steps[index - 1];
          const rateAvailable =
            available &&
            (previous === undefined || stepAvailable(previous, availability));

          return (
            <li
              key={step.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(8rem,11rem)_minmax(0,1fr)_minmax(8rem,10rem)]"
            >
              <span className="font-medium sm:row-span-2">
                {t(`steps.${step.key}`)}
              </span>
              <span
                aria-hidden="true"
                className="col-span-2 row-start-2 h-5 overflow-hidden rounded-md bg-v2-track sm:col-span-1 sm:col-start-2 sm:row-span-2 sm:row-start-1"
              >
                {available ? (
                  <span
                    className={fillClassName(step)}
                    style={{ width: `${(step.count / widest) * 100}%` }}
                  />
                ) : null}
              </span>
              <span className="col-start-2 row-start-1 text-right font-semibold tabular-nums sm:col-start-3 sm:text-left">
                {available ? format.count(step.count) : unavailable("value")}
              </span>
              <span className="col-span-2 row-start-3 type-v2-small text-v2-muted-foreground sm:col-span-1 sm:col-start-3 sm:row-start-2">
                {rateAvailable
                  ? conversionText(step, previous)
                  : step.conversion === null
                    ? null
                    : unavailable("value")}
              </span>
            </li>
          );
        })}
      </ol>
    </V2SectionCard>
  );

  function conversionText(
    step: PipelineStep,
    previous: PipelineStep | undefined,
  ): string | null {
    if (step.conversion === null || previous === undefined) return null;
    if (step.conversion.kind === "tooFew") return t("tooFew");

    return t("conversion", {
      rate: format.percent(step.conversion.ratio),
      previous: t(`steps.${previous.key}`).toLowerCase(),
    });
  }
}
