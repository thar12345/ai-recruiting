import { useId } from "react";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  LoaderCircleIcon,
  SquareIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { PackOpenButton } from "@/features/chat/components/pack-open-button";
import type {
  JobEnd,
  JobStatusModel,
  JobStep,
} from "@/features/chat/job-watch-view-model";
import { sourcingRunFailureMessageKey } from "@/features/roles/sourcing-run-failure";
import { cn } from "@/lib/utils";

const microUsdPerDollar = 1_000_000;

/** A step still to come is muted and also says Waiting, never colour alone. */
const waitingStepStyle = "text-muted-foreground";

function StepIcon({ status }: Readonly<{ status: JobStep["status"] }>) {
  if (status === "done")
    return <CheckIcon aria-hidden="true" className="size-4 shrink-0" />;
  if (status === "current")
    return (
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
      />
    );
  return <CircleIcon aria-hidden="true" className="size-4 shrink-0" />;
}

function stepLabel(
  t: ReturnType<typeof useTranslations<"Product.Chat.job">>,
  step: JobStep,
): string {
  return step.key === "reading"
    ? t("steps.reading", { count: step.count ?? 0 })
    : t(`steps.${step.key}`);
}

type JobTranslate = ReturnType<typeof useTranslations<"Product.Chat.job">>;
type SourcingTranslate = ReturnType<
  typeof useTranslations<"Product.Role.sourcing">
>;

/** How an ended search ended, in words: the one sentence the card shows and says. */
function endText(
  t: JobTranslate,
  sourcing: SourcingTranslate,
  end: JobEnd,
): string {
  switch (end.kind) {
    case "done":
      if (end.matchCount === null) return t("end.doneUnknown");
      return end.nearMissCount === null || end.nearMissCount === 0
        ? t("end.done", { count: end.matchCount })
        : t("end.doneWithNearMisses", {
            matches: end.matchCount,
            nearMisses: end.nearMissCount,
          });
    case "failed":
      return t("end.failed", {
        reason: sourcing(sourcingRunFailureMessageKey(end.failureCode)),
      });
    case "stopped":
      return t("end.stopped");
  }
}

/**
 * The visible line for an ended search. It is not a live region itself: the
 * card's one persistent live region says the same sentence, so a screen reader
 * announces the ending once, not twice.
 */
function EndAlert({ end, text }: Readonly<{ end: JobEnd; text: string }>) {
  const alert = {
    done: { icon: CircleCheckIcon, variant: "success" },
    failed: { icon: CircleAlertIcon, variant: "destructive" },
    stopped: { icon: SquareIcon, variant: "info" },
  } as const;
  const { icon: Icon, variant } = alert[end.kind];
  return (
    <Alert role={undefined} variant={variant}>
      <Icon aria-hidden="true" />
      <AlertDescription>
        <span className="type-reading">{text}</span>
      </AlertDescription>
    </Alert>
  );
}

/**
 * Where a background search is, drawn from the last watch the poller read. It
 * owns no state and makes no request, so the same view draws every state on the
 * specimen page. A step is its icon and its words, a settled search is one line
 * saying how it ended, and a screen reader hears each change as one polite
 * status line.
 */
export function JobStatusCardView({
  halted,
  model,
}: Readonly<{
  /** The poller gave up while the search could still have moved. */
  halted: boolean;
  model: JobStatusModel;
}>) {
  const t = useTranslations("Product.Chat.job");
  const sourcing = useTranslations("Product.Role.sourcing");
  const headingId = useId();
  const current = model.steps.find((step) => step.status === "current");
  const ended = model.end === null ? null : endText(t, sourcing, model.end);
  // One live region stays mounted through every state and only its words
  // change, which is what a screen reader announces: a region that arrives
  // already holding its text is not.
  const liveText =
    ended ??
    (halted ? t("halted") : current === undefined ? "" : stepLabel(t, current));

  return (
    <Card
      aria-labelledby={headingId}
      className="min-w-0 px-3"
      role="group"
      size="sm"
    >
      <p className="type-reading font-semibold" id={headingId}>
        {model.runNumber === null
          ? t("heading")
          : t("headingNumbered", { number: model.runNumber })}
      </p>
      <p className="sr-only" role="status">
        {liveText}
      </p>
      {model.end === null || ended === null ? (
        <ol aria-label={t("stepsLabel")} className="flex flex-col gap-1.5">
          {model.steps.map((step) => (
            <li
              className={cn(
                "flex min-w-0 items-center gap-2 type-reading",
                step.status === "waiting" && waitingStepStyle,
              )}
              key={step.key}
            >
              <StepIcon status={step.status} />
              <span className="min-w-0 break-words">{stepLabel(t, step)}</span>
              <span className="sr-only">{t(`stepState.${step.status}`)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <EndAlert end={model.end} text={ended} />
      )}
      {model.spend === null ? null : (
        <p className="type-reading text-muted-foreground">
          {model.spend.capMicroUsd === null
            ? t("spendUncapped", {
                spent: model.spend.costMicroUsd / microUsdPerDollar,
              })
            : t("spend", {
                cap: model.spend.capMicroUsd / microUsdPerDollar,
                spent: model.spend.costMicroUsd / microUsdPerDollar,
              })}
        </p>
      )}
      {halted && model.end === null ? (
        <p className="type-reading text-muted-foreground">{t("halted")}</p>
      ) : null}
      {model.opener === null || model.end?.kind !== "done" ? null : (
        <PackOpenButton
          label={t("openPack")}
          matches={model.end.matchCount}
          nearMisses={model.end.nearMissCount}
          opener={model.opener}
        />
      )}
      {model.roleHref === null ? null : (
        <Link
          className="w-fit rounded-sm type-reading text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          href={model.roleHref}
        >
          {t("openCandidates")}
        </Link>
      )}
    </Card>
  );
}
