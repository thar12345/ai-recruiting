"use client";

import { PauseIcon } from "lucide-react";
import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
} from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { idleAutonomousSourcingResumeActionState } from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-action-state";
import { resumeAutonomousSourcingAction } from "@/features/autonomous-sourcing/autonomous-sourcing-cycle-actions";
import type { AutonomousSourcingAdvanceView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { cn } from "@/lib/utils";

/**
 * Why sourcing is paused for this Role, and how the pause clears. It sits under
 * the Role's header, so every Role page shows it. Resume is offered only for the two
 * pauses a Member can lift here; the others say what clears them. A Member's pause and
 * the weekly approval target are holds, not stored pauses, and carry no Resume button on
 * this page: the week's target says the Monday it lifts in the time zone it is counted in. Each press posts a fresh
 * idempotency key and the lock version the page was drawn from, so a pause that
 * changed meanwhile is refused instead of lifted blind. The notice stays mounted when
 * the pause is gone, so the confirmation is announced after the page refreshes.
 */
export function AutonomousSourcingPauseBanner({
  advance,
  roleId,
}: Readonly<{ advance: AutonomousSourcingAdvanceView; roleId: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.role");
  const format = useFormatter();
  const [state, submit, pending] = useActionState(
    resumeAutonomousSourcingAction,
    idleAutonomousSourcingResumeActionState,
  );
  const titleId = useId();
  const reasonId = useId();
  const confirmation = useRef<HTMLParagraphElement>(null);
  const { pauseReason } = advance;
  const confirmed = pauseReason === null && state.status === "success";
  // The monthly pause lifts at the next UTC month; the weekly target lifts when the approval week
  // turns over, which is Monday in the time zone the week is counted in.
  const resetDate =
    pauseReason === "weekly_target_met"
      ? format.dateTime(new Date(advance.weekResetsAt), {
          dateStyle: "long",
          timeZone: advance.weekTimeZone,
        })
      : format.dateTime(new Date(advance.monthResetsAt), {
          dateStyle: "long",
          timeZone: "UTC",
        });

  // The Resume button leaves with the pause, so focus moves to the confirmation
  // instead of falling back to the top of the page.
  useEffect(() => {
    if (confirmed) confirmation.current?.focus();
  }, [confirmed]);

  function resume() {
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("expectedLockVersion", String(advance.lockVersion));
    formData.set("idempotencyKey", crypto.randomUUID());
    startTransition(() => submit(formData));
  }

  const message =
    state.status === "error"
      ? t(`pause.errors.${state.code}`)
      : state.status === "success"
        ? t("pause.resumed")
        : null;

  if (pauseReason === null) {
    if (message === null) return null;
    return (
      <div className="border-b bg-card px-4 py-3 sm:px-6">
        <p
          className="type-body text-muted-foreground"
          ref={confirmation}
          role="status"
          tabIndex={-1}
        >
          {message}
        </p>
      </div>
    );
  }

  return (
    <div className="border-b bg-card px-4 py-4 sm:px-6">
      <Alert aria-labelledby={titleId} role="region" variant="warning">
        <PauseIcon aria-hidden="true" />
        <AlertTitle id={titleId}>{t("pause.title")}</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-3">
          <p id={reasonId}>
            {t(`pause.reasons.${pauseReason}`, {
              count: advance.undecidedTotal,
              date: resetDate,
              limit: advance.queueLimit,
              timeZone: advance.weekTimeZone,
            })}
          </p>
          {advance.overridable ? (
            <Button
              aria-describedby={reasonId}
              disabled={pending}
              onClick={resume}
              type="button"
              variant="outline"
            >
              {pending ? t("pause.resuming") : t("pause.resume")}
            </Button>
          ) : null}
          <div role="status">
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
        </AlertDescription>
      </Alert>
    </div>
  );
}
