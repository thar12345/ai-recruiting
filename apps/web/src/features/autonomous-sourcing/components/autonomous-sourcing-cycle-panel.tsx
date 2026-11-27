"use client";

import { startTransition, useActionState, useId } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  idleAutonomousSourcingCycleActionState,
  type AutonomousSourcingCycleActionErrorCode,
} from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-action-state";
import { startAutonomousSourcingCycleAction } from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-actions";
import type {
  AutonomousSourcingAdvanceView,
  AutonomousSourcingRoleView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { cn } from "@/lib/utils";

import { AutonomousSourcingCycleRefresher } from "./autonomous-sourcing-cycle-refresher";

/** What the engine waits for, as the line under the cycle's status; null where the status says it. */
function waitingLineKey(
  state: AutonomousSourcingAdvanceView["state"],
):
  | "company_brain_missing"
  | "client_stage_unknown"
  | "seniority_band_missing"
  | "starting"
  | "waiting_for_cycle"
  | "waiting_for_decisions"
  | "waiting_for_learning"
  | "waiting_for_sourcing_run"
  | "waiting_for_target_list_build"
  | null {
  return state === "not_enabled" || state === "paused" ? null : state;
}

/**
 * The Role's cycle: how the latest one stands, what it cost, what the engine waits
 * for before it starts the next by itself, the month's spend against the cap, and
 * the button that starts the next now. The button reads Start cycle until a cycle
 * has run since the switch, then Run next cycle now. Each press posts a fresh
 * idempotency key, so a retry of one intent is a repeat and a new intent is a new
 * request. The button is disabled with its reason while the database would refuse
 * it, and a refusal made after the page loaded is shown beside it.
 */
export function AutonomousSourcingCyclePanel({
  view,
}: Readonly<{ view: AutonomousSourcingRoleView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role");
  const [state, submit, pending] = useActionState(
    startAutonomousSourcingCycleAction,
    idleAutonomousSourcingCycleActionState,
  );
  const headingId = useId();
  const reasonId = useId();
  const messageId = useId();
  const { advance, cycle } = view;
  const { runNowBlocker } = advance;
  const waitingLine = view.enabled ? waitingLineKey(advance.state) : null;

  function start() {
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("idempotencyKey", crypto.randomUUID());
    startTransition(() => submit(formData));
  }

  function refusal(code: AutonomousSourcingCycleActionErrorCode): string {
    return code === "invalid" ||
      code === "not_found" ||
      code === "state_conflict" ||
      code === "unavailable" ||
      code === "too_few_decisions" ||
      code === "waiting_for_learning"
      ? t(`errors.${code}`)
      : t(`blockers.${code}`);
  }

  function blockerText(code: NonNullable<typeof runNowBlocker>): string {
    if (code === "too_few_decisions") {
      return t("blockers.too_few_decisions", {
        needed: Math.max(
          advance.decisionBatchMin - (advance.decisionsSinceCycle ?? 0),
          1,
        ),
        percent: advance.latestCycle?.requiredPercent ?? 80,
      });
    }
    return t(`blockers.${code}`);
  }

  const message =
    state.status === "error"
      ? refusal(state.code)
      : state.status === "success"
        ? t("started")
        : null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-b bg-card px-4 py-4 sm:px-6"
    >
      <AutonomousSourcingCycleRefresher active={cycle?.active ?? false} />
      <h2
        className="font-heading type-section-title font-semibold"
        id={headingId}
      >
        {t("cycle.heading")}
      </h2>
      <div className="flex flex-col gap-1" role="status">
        <p className="type-reading">
          {cycle === null
            ? t("cycle.none")
            : t(`cycle.${cycle.stateKey}`, { number: cycle.cycleNumber })}
        </p>
        {cycle !== null && cycle.stopReason !== null ? (
          <p className="type-body text-muted-foreground">
            {t(`cycle.stopped.${cycle.stopReason}`)}
          </p>
        ) : null}
        {cycle === null ? null : (
          <p className="type-body text-muted-foreground">
            {t("cycle.cost", { cost: cycle.costUsd })}
          </p>
        )}
      </div>
      {waitingLine === null ? null : (
        <p className="type-body text-muted-foreground">
          {t(`advance.${waitingLine}`, {
            cycle: advance.latestCycle?.cycleNumber ?? 0,
            decided: advance.latestCycle?.decided ?? 0,
            percent: advance.latestCycle?.requiredPercent ?? 0,
            shown: advance.latestCycle?.shown ?? 0,
          })}
        </p>
      )}
      <p className="type-body text-muted-foreground">
        {t("spend", {
          cap: view.spend.monthlyCapUsd,
          spent: view.spend.monthUsd,
        })}
      </p>
      <div className="flex flex-col items-start gap-2">
        <Button
          aria-describedby={runNowBlocker === null ? undefined : reasonId}
          disabled={runNowBlocker !== null || pending}
          onClick={start}
          type="button"
        >
          {pending
            ? t("starting")
            : advance.latestCycle === null
              ? t("start")
              : t("runNow")}
        </Button>
        {runNowBlocker === null ? null : (
          <p className="type-body text-muted-foreground" id={reasonId}>
            {blockerText(runNowBlocker)}
          </p>
        )}
        <div aria-live="polite" id={messageId}>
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
      </div>
    </section>
  );
}
