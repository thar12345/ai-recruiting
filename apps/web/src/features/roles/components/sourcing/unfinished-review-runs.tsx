"use client";

import Link from "next/link";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function UnfinishedReviewRuns({
  data,
  roleId,
  threadParam = null,
}: Readonly<{
  data: CandidateReviewRunsData;
  roleId: string;
  /** PRO-327. The chat the page is showing, kept when the Member pages the
   * Role-wide list so paging does not move them to another chat. */
  threadParam?: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.reviewRuns");
  const untitledChat = useTranslations("Product.Role.sourcing")(
    "threads.untitled",
  );
  if (data.status === "unavailable") {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("unavailableTitle")}</AlertTitle>
        <AlertDescription>{t("unavailableDescription")}</AlertDescription>
      </Alert>
    );
  }
  if (data.result.outcome !== "loaded") return null;
  if (data.result.runs.length === 0) return null;
  const last = data.result.runs.at(-1)!;
  const olderRunsParams = new URLSearchParams();
  if (threadParam !== null) olderRunsParams.set("thread", threadParam);
  olderRunsParams.set("reviewRunsBefore", String(last.runNumber));
  const olderRunsHref =
    `/roles/${roleId}/sourcing?${olderRunsParams.toString()}` as Route;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("title")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {data.result.runs.map((run) => (
            <li
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              key={run.runId}
            >
              <div>
                <p className="font-medium">
                  {t("run", { run: run.runNumber })}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("thread", {
                    title: run.threadTitle ?? untitledChat,
                  })}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("counts", {
                    pending: run.pendingCount,
                    skipped: run.skippedCount,
                  })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  className={buttonVariants({ size: "sm" })}
                  href={candidateReviewHref(roleId, {
                    runId: run.runId,
                    pass: run.entryPass,
                    afterResultId: null,
                    candidateId: run.entryResultId,
                  })}
                >
                  {run.entryPass === "pending"
                    ? t("resume")
                    : t("reviewSkipped")}
                </Link>
                <Link
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                  href={`/roles/${roleId}/sourcing?thread=${run.strategyId}&run=${run.runId}`}
                >
                  {t("results")}
                </Link>
              </div>
            </li>
          ))}
        </ul>
        {data.result.hasMore ? (
          <Link
            className={buttonVariants({ size: "sm", variant: "ghost" })}
            href={olderRunsHref}
          >
            {t("more")}
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
