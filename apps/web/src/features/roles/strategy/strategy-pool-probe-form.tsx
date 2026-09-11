"use client";

import { useActionState } from "react";

import {
  classifyStrategyPoolSize,
  strategyPoolProbePolicyV1,
} from "@provena/contracts/browser";
import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { estimateStrategyPoolSizeAction } from "@/features/roles/strategy/strategy-pool-probe-actions";

const resultMessageKeys = Object.freeze({
  estimated: "results.unavailable",
  forbidden: "results.forbidden",
  stale: "results.stale",
  unavailable: "results.unavailable",
  waiting: "results.waiting",
} as const);

/** Explicit, identifier-only estimate of the exact Strategy version's pool. */
export function StrategyPoolProbeForm({
  roleId,
  strategyVersionId,
}: Readonly<{ roleId: string; strategyVersionId: string }>) {
  const t = useTranslations(
    "Product.Role.sourcing.strategy.execution.poolProbe",
  );
  const format = useFormatter();
  const [state, action, pending] = useActionState(
    estimateStrategyPoolSizeAction,
    null,
  );
  const estimate =
    state?.outcome === "estimated" &&
    state.totalCount !== null &&
    state.observedAt !== null
      ? { observedAt: state.observedAt, totalCount: state.totalCount }
      : null;
  const band =
    estimate === null ? null : classifyStrategyPoolSize(estimate.totalCount);

  return (
    <form
      action={action}
      className="flex flex-col items-start gap-2"
      data-slot="strategy-pool-probe"
    >
      <input name="roleId" type="hidden" value={roleId} />
      <input name="strategyVersionId" type="hidden" value={strategyVersionId} />
      <p className="type-label">{t("title")}</p>
      <Button disabled={pending} type="submit" variant="outline">
        {pending ? t("estimating") : t("estimate")}
      </Button>
      <p className="type-caption text-muted-foreground">
        {t("bound", {
          credits: format.number(
            strategyPoolProbePolicyV1.maximumCreditsMilli / 1_000,
          ),
        })}
      </p>
      <div aria-live="polite" className="type-caption" role="status">
        {state === null ? null : estimate === null ? (
          <p>{t(resultMessageKeys[state.outcome])}</p>
        ) : (
          <p>
            {t("results.estimated", {
              count: format.number(estimate.totalCount),
            })}{" "}
            {t("results.observedAt", {
              time: format.dateTime(new Date(estimate.observedAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        )}
      </div>
      {band === "too_broad" || band === "too_narrow" ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {band === "too_broad" ? t("tooBroad.title") : t("tooNarrow.title")}
          </AlertTitle>
          <AlertDescription>
            {band === "too_broad"
              ? t("tooBroad.description", {
                  threshold: format.number(
                    strategyPoolProbePolicyV1.broadPoolAbove,
                  ),
                })
              : t("tooNarrow.description", {
                  threshold: format.number(
                    strategyPoolProbePolicyV1.narrowPoolBelow,
                  ),
                })}
          </AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
