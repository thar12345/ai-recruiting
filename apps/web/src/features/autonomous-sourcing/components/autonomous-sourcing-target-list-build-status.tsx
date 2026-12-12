"use client";

import { CircleAlertIcon } from "lucide-react";
import { startTransition, useActionState, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  idleAutonomousSourcingRefreshActionState,
  type AutonomousSourcingRefreshErrorCode,
} from "@/features/autonomous-sourcing/autonomous-sourcing-company-action-state";
import { refreshAutonomousSourcingTargetListAction } from "@/features/autonomous-sourcing/autonomous-sourcing-company-actions";
import type {
  AutonomousSourcingTargetListBuildPanelView,
  AutonomousSourcingTargetListBuildSummaryView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { cn } from "@/lib/utils";

const unknownFailure = "output_invalid";

function Sentences({
  build,
}: Readonly<{ build: AutonomousSourcingTargetListBuildSummaryView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.build");
  const format = useFormatter();
  const time = (iso: string) =>
    format.dateTime(new Date(iso), {
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      month: "short",
      timeZone: "UTC",
      timeZoneName: "short",
      year: "numeric",
    });
  const cycle =
    build.cycleStartOutcome === null ? null : (
      <p className="type-body text-muted-foreground">
        {t(`cycle.${build.cycleStartOutcome}`)}
      </p>
    );
  if (build.key === "running") {
    return (
      <p className="type-reading">
        {t("running", { time: time(build.requestedAt) })}
      </p>
    );
  }
  if (build.key === "failed") {
    const reason = build.errorCode ?? unknownFailure;
    return (
      <>
        <p className="type-reading">
          {t("failed", {
            reason: t(`reasons.${reason}`),
          })}
        </p>
        {cycle}
      </>
    );
  }
  return (
    <>
      <p className="type-reading">
        {t("built", {
          added: build.counts.added,
          excluded: build.counts.excluded,
          merged: build.counts.merged,
          notConfirmed: build.counts.notConfirmed,
          time: time(build.completedAt ?? build.requestedAt),
        })}
      </p>
      {build.counts.notChecked === 0 ? null : (
        <p className="type-body text-muted-foreground">
          {t("notChecked", { count: build.counts.notChecked })}
        </p>
      )}
      {cycle}
    </>
  );
}

/**
 * How the Role's latest build of the list went, and the Refresh button that asks
 * for another. The status is words, never colour: a build in progress, one that
 * ended with its counts and what the first cycle did, or one that failed with its
 * reason and the promise that the list is unchanged. Each press posts a fresh
 * idempotency key, so a retry of one intent is a repeat and a press made while a
 * build runs finds that build. The button is disabled with its reason while the
 * database would refuse it, and a refusal made after the page loaded is shown
 * beside it. A failed read of the status is an alert, and the list stays.
 */
export function AutonomousSourcingTargetListBuildStatus({
  panel,
  roleId,
}: Readonly<{
  panel: AutonomousSourcingTargetListBuildPanelView;
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const [state, submit, pending] = useActionState(
    refreshAutonomousSourcingTargetListAction,
    idleAutonomousSourcingRefreshActionState,
  );
  const headingId = useId();
  const reasonId = useId();

  if (panel.status === "unavailable") {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("build.unavailable.title")}</AlertTitle>
        <AlertDescription>
          {t("build.unavailable.description")}
        </AlertDescription>
      </Alert>
    );
  }

  const { blocker } = panel.refresh;

  function refresh() {
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("idempotencyKey", crypto.randomUUID());
    startTransition(() => submit(formData));
  }

  function refusal(code: AutonomousSourcingRefreshErrorCode): string {
    return code === "invalid" ||
      code === "not_found" ||
      code === "conflict" ||
      code === "unavailable"
      ? t(`refresh.errors.${code}`)
      : t(`refresh.blockers.${code}`);
  }

  const message =
    state.status === "error"
      ? refusal(state.code)
      : state.status === "success"
        ? t(state.running ? "refresh.running" : "refresh.requested")
        : null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h2
        className="font-heading type-section-title font-semibold"
        id={headingId}
      >
        {t("build.heading")}
      </h2>
      <div className="flex flex-col gap-1" role="status">
        {panel.build === null ? (
          <p className="type-reading">{t("build.none")}</p>
        ) : (
          <Sentences build={panel.build} />
        )}
        {message === null ? null : (
          <p
            className={cn("type-body", {
              "text-destructive": state.status === "error",
              "text-muted-foreground": state.status !== "error",
            })}
          >
            {message}
          </p>
        )}
      </div>
      <div className="flex flex-col items-start gap-2">
        <Button
          aria-describedby={blocker === null ? undefined : reasonId}
          disabled={blocker !== null || pending}
          onClick={refresh}
          type="button"
          variant="outline"
        >
          {pending ? t("refresh.pending") : t("refresh.button")}
        </Button>
        {blocker === null ? null : (
          <p className="type-body text-muted-foreground" id={reasonId}>
            {t(`refresh.blockers.${blocker}`)}
          </p>
        )}
      </div>
    </section>
  );
}
