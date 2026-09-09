"use client";

import type { SourcingRunHistory } from "@provena/contracts/browser";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

function historyBadgeVariant(selected: boolean): "default" | "secondary" {
  return selected ? "default" : "secondary";
}

function historyButtonVariant(selected: boolean): "outline" | "secondary" {
  return selected ? "secondary" : "outline";
}

export function SourcingRunHistorySkeleton() {
  const t = useTranslations("Product.Role.sourcing.history");
  return (
    <Card
      aria-busy="true"
      aria-labelledby="sourcing-run-history-title"
      aria-label={t("loading")}
    >
      <CardHeader>
        <CardTitle>
          <h2 id="sourcing-run-history-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </CardContent>
    </Card>
  );
}

export function SourcingRunHistoryPanel({
  history,
  selectedRunId,
}: Readonly<{
  history: SourcingRunHistory;
  selectedRunId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.history");
  const format = useFormatter();
  return (
    <Card
      aria-labelledby="sourcing-run-history-title"
      data-slot="sourcing-run-history"
    >
      <CardHeader>
        <CardTitle>
          <h2 id="sourcing-run-history-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {history.runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ol className="grid gap-2">
            {history.runs.map((run) => {
              const selected =
                run.id === (selectedRunId ?? history.latestRunId);
              return (
                <li
                  className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                  key={run.id}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {t("run", { number: run.runNumber })}
                      </span>
                      <Badge variant={historyBadgeVariant(selected)}>
                        {selected ? t("selected") : t(`statuses.${run.status}`)}
                      </Badge>
                    </div>
                    <p className="type-caption text-muted-foreground">
                      {t("summary", {
                        date: format.dateTime(
                          new Date(run.createdAt),
                          "shortDateTime",
                        ),
                        qualified: run.qualifiedCount,
                        returned: run.returnedCount,
                        source: t(`sources.${run.source}`),
                      })}
                    </p>
                  </div>
                  <Button
                    render={
                      <Link
                        href={`/roles/${history.roleId}/sourcing?runId=${run.id}`}
                      />
                    }
                    size="sm"
                    variant={historyButtonVariant(selected)}
                  >
                    {selected ? t("viewing") : t("view")}
                  </Button>
                </li>
              );
            })}
          </ol>
        )}
        {history.truncated ? (
          <p className="mt-3 type-caption text-muted-foreground">
            {t("truncated")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
