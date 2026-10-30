"use client";

import Link from "next/link";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  NavigationPendingStatus,
  useOptimisticNavigationTarget,
} from "@/components/product/navigation-pending";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { SourcingResultsViewMode } from "@/features/roles/sourcing-results-view-model";
import {
  reviewRunHref,
  reviewRunsOlderHref,
  toReviewRunPickerView,
  type ReviewRunPickerItemView,
} from "@/features/roles/sourcing-step-view-model";

/** The run the Review step is showing. It is built from the results read, not
 * from the Role-wide list, which omits a run that is fully decided, still
 * evaluating, superseded or older than the list's cursor. A null date or
 * count is a run that has not completed. */
export type ReviewRunPickerCurrentRun = Readonly<{
  runId: string;
  runNumber: number;
  source: ReviewRunPickerItemView["source"];
  completedAt: string | null;
  undecidedCount: number | null;
}>;

/** PRO-365. The Review step's run picker: the run on screen first, then the
 * Role's other unfinished runs, whichever chat ran them. Choosing one moves to
 * its chat and run, in the Focus or Cards view the Member is on (PRO-370).
 *
 * The menu closes on a click, which unmounts its links, so the pending state
 * lives on the trigger: it names the run just chosen, with a spinner, until
 * the server's run is that one or the URL moves on. */
export function ReviewRunPicker({
  currentRun,
  currentSearch,
  currentThreadId,
  reviewRuns,
  roleId,
  view,
}: Readonly<{
  currentRun: ReviewRunPickerCurrentRun | null;
  currentSearch: string;
  currentThreadId: string | null;
  reviewRuns: CandidateReviewRunsData;
  roleId: string;
  view: SourcingResultsViewMode;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const loaded =
    reviewRuns.status === "ready" && reviewRuns.result.outcome === "loaded"
      ? reviewRuns.result
      : null;
  // A run is only reachable through its chat.
  const current = currentThreadId === null ? null : currentRun;
  const [shownRunId, chooseRun] = useOptimisticNavigationTarget<string | null>(
    current?.runId ?? null,
  );
  const others: readonly ReviewRunPickerItemView[] =
    loaded === null
      ? []
      : toReviewRunPickerView(loaded.runs).filter(
          (run) => run.runId !== current?.runId,
        );
  const olderRunNumber =
    loaded?.hasMore === true ? (loaded.runs.at(-1)?.runNumber ?? null) : null;
  if (current === null && others.length === 0) return null;

  const dayMonth = (iso: string) => format.dateTime(new Date(iso), "dayMonth");
  const otherLabel = (run: ReviewRunPickerItemView) => {
    const values = {
      run: run.runNumber,
      date: dayMonth(run.completedAt),
      count: run.undecidedCount,
    };
    const imported = run.source === "linkedin_url_import";
    if (run.strategyId === currentThreadId) {
      return imported
        ? t("reviewRuns.itemImport", values)
        : t("reviewRuns.item", values);
    }
    const otherValues = {
      ...values,
      title: run.threadTitle ?? t("threads.untitled"),
    };
    return imported
      ? t("reviewRuns.itemImportOtherChat", otherValues)
      : t("reviewRuns.itemOtherChat", otherValues);
  };
  const currentLabel =
    current === null
      ? t("reviewRuns.pickerLabel")
      : current.completedAt === null || current.undecidedCount === null
        ? current.source === "linkedin_url_import"
          ? t("reviewRuns.runImport", { run: current.runNumber })
          : t("reviewRuns.run", { run: current.runNumber })
        : t(
            current.source === "linkedin_url_import"
              ? "reviewRuns.itemImport"
              : "reviewRuns.item",
            {
              run: current.runNumber,
              date: dayMonth(current.completedAt),
              count: current.undecidedCount,
            },
          );

  const opening =
    shownRunId === (current?.runId ?? null)
      ? undefined
      : others.find((run) => run.runId === shownRunId);
  const openingLabel = opening === undefined ? null : otherLabel(opening);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button size="sm" type="button" variant="outline" />}
        >
          {openingLabel === null ? null : (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          )}
          {openingLabel ?? currentLabel}
          <ChevronDownIcon aria-hidden="true" data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-auto max-w-[calc(100vw-2rem)] min-w-56"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("reviewRuns.pickerLabel")}</DropdownMenuLabel>
            {current !== null && currentThreadId !== null ? (
              <DropdownMenuItem
                className="whitespace-normal"
                render={
                  <Link
                    aria-current="true"
                    onNavigate={() => chooseRun(current.runId)}
                    href={
                      reviewRunHref(
                        roleId,
                        currentThreadId,
                        current.runId,
                        view,
                      ) as Route
                    }
                  />
                }
              >
                {currentLabel}
                <CheckIcon aria-hidden="true" className="ml-auto" />
              </DropdownMenuItem>
            ) : null}
            {others.map((run) => (
              <DropdownMenuItem
                className="whitespace-normal"
                key={run.runId}
                render={
                  <Link
                    onNavigate={() => chooseRun(run.runId)}
                    href={
                      reviewRunHref(
                        roleId,
                        run.strategyId,
                        run.runId,
                        view,
                      ) as Route
                    }
                  />
                }
              >
                {otherLabel(run)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          {olderRunNumber === null ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                render={
                  <Link
                    href={
                      reviewRunsOlderHref(
                        roleId,
                        currentSearch,
                        olderRunNumber,
                      ) as Route
                    }
                  />
                }
              >
                {t("reviewRuns.more")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <NavigationPendingStatus target={openingLabel} />
    </>
  );
}

export function ReviewRunsUnavailableAlert() {
  const t = useTranslations("Product.Role.sourcing.reviewRuns");
  return (
    <Alert variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("unavailableTitle")}</AlertTitle>
      <AlertDescription>{t("unavailableDescription")}</AlertDescription>
    </Alert>
  );
}
