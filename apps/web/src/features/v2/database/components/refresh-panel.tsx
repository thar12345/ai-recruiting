import { RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { sampleAccount } from "@/features/v2/sample-data/shared";
import { cn } from "@/lib/utils";

import { capLeftCents, canRefresh, sortRuns } from "../database-model";
import { useDatabaseFormat } from "../use-database-format";
import type { SampleDatabase } from "../../sample-data/database";

export type RefreshPhase = "idle" | "running" | "failed";

type RefreshState =
  "running" | "scheduledRunning" | "capUsed" | "failed" | "done" | "idle";

function stateOf(
  dataset: SampleDatabase,
  phase: RefreshPhase,
  scheduledRunning: boolean,
  finishedThisVisit: boolean,
): RefreshState {
  if (phase === "running") return "running";
  if (scheduledRunning) return "scheduledRunning";
  if (!canRefresh(dataset)) return "capUsed";
  if (phase === "failed") return "failed";
  return finishedThisVisit ? "done" : "idle";
}

/** The last and next refresh, and the Refresh now button with its reason. */
export function RefreshPanel({
  dataset,
  onRefresh,
  phase,
  scheduledRunning,
}: Readonly<{
  dataset: SampleDatabase;
  onRefresh: () => void;
  phase: RefreshPhase;
  scheduledRunning: boolean;
}>) {
  const t = useTranslations("V2.Database.refresh");
  const display = useDatabaseFormat();
  const lastRun = sortRuns(dataset.runs)[0];
  const finishedThisVisit = dataset.runs.some((run) => run.startedAt === null);
  const state = stateOf(dataset, phase, scheduledRunning, finishedThisVisit);
  const left = display.money(capLeftCents(dataset));
  const disabled =
    state === "running" || state === "scheduledRunning" || state === "capUsed";

  function lastRefreshText(): string {
    if (lastRun === undefined) return t("tomorrow");
    if (lastRun.startedAt === null) return t("justNow");
    const time = display.time(lastRun.startedAt);

    return display.isToday(lastRun.startedAt, dataset.today)
      ? t("today", { time })
      : t("earlier", { date: display.date(lastRun.startedAt), time });
  }

  function lastRefreshMeta(): string {
    if (lastRun === undefined) return "";
    if (lastRun.result.kind === "stoppedAtCap") return t("stoppedMeta");
    const minutes = lastRun.result.minutes;

    return lastRun.trigger === "manual"
      ? t("manualMeta", { name: sampleAccount.name, minutes })
      : t("scheduledMeta", { minutes });
  }

  function statusText(): string {
    switch (state) {
      case "running":
        return t("statusRunning", {
          count: dataset.companies.filter(
            (company) => company.trackingStatus === "tracked",
          ).length,
        });
      case "scheduledRunning":
        return t("statusScheduledRunning");
      case "capUsed":
        return t("statusCapUsed", { left });
      case "failed":
        return t("statusFailed");
      case "done":
        return t("statusDone", { left });
      case "idle":
        return t("statusIdle", {
          cap: display.wholeDollars(dataset.dailyCapCents),
          left,
        });
    }
  }

  return (
    <V2Card
      role="region"
      aria-label={t("label")}
      className="flex flex-col gap-3 px-5 py-4 xl:w-96 xl:shrink-0"
    >
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <div className="flex flex-col gap-0.5">
          <span className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
            {t("lastRefresh")}
          </span>
          <span className="font-semibold">{lastRefreshText()}</span>
          <span className="type-v2-small text-v2-muted-foreground">
            {lastRefreshMeta()}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
            {t("nextRefresh")}
          </span>
          <span className="font-semibold">{t("tomorrow")}</span>
          <span className="type-v2-small text-v2-muted-foreground">
            {t("scheduledDaily")}
          </span>
        </div>
      </div>
      <V2PillButton disabled={disabled} onClick={onRefresh} className="w-full">
        <RefreshCwIcon
          aria-hidden="true"
          className={cn(state === "running" && "motion-safe:animate-spin")}
        />
        {state === "running" ? t("running") : t("button")}
      </V2PillButton>
      <p
        role="status"
        data-state={state}
        className="type-v2-small text-v2-muted-foreground data-[state=failed]:text-v2-error"
      >
        {statusText()}
      </p>
    </V2Card>
  );
}
