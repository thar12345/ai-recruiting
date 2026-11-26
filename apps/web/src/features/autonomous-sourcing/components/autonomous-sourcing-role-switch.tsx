"use client";

import { startTransition, useId, useOptimistic, useActionState } from "react";
import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { setAutonomousSourcingAction } from "@/features/autonomous-sourcing/autonomous-sourcing-actions";
import { idleAutonomousSourcingActionState } from "@/features/autonomous-sourcing/autonomous-sourcing-action-state";
import type { AutonomousSourcingRowView } from "@/features/autonomous-sourcing/autonomous-sourcing-state";
import { cn } from "@/lib/utils";

/**
 * One Role's switch. Each change posts a fresh idempotency key, so a retry of
 * the same intent is answered as a repeat and a new intent is a new request.
 * Switching off is always allowed; switching on waits for the Role to be ready.
 */
export function AutonomousSourcingRoleSwitch({
  row,
}: Readonly<{ row: AutonomousSourcingRowView }>) {
  const t = useTranslations("Product.AutonomousSourcing");
  const [state, submit, pending] = useActionState(
    setAutonomousSourcingAction,
    idleAutonomousSourcingActionState,
  );
  const [shownEnabled, showEnabled] = useOptimistic(row.enabled);
  const reasonId = useId();
  const messageId = useId();
  // Off Roles that are not ready cannot be switched on; the reason says why.
  const blockedBy =
    row.enabled || row.readiness === "ready" ? null : row.readiness;

  function change(enabled: boolean) {
    const formData = new FormData();
    formData.set("roleId", row.roleId);
    formData.set("enabled", String(enabled));
    formData.set("expectedLockVersion", row.lockVersion);
    formData.set("idempotencyKey", crypto.randomUUID());
    startTransition(() => {
      showEnabled(enabled);
      submit(formData);
    });
  }

  const message =
    state.status === "error"
      ? t(`errors.${state.code}`)
      : state.status === "success"
        ? t(state.enabled ? "saved.on" : "saved.off", { role: row.roleTitle })
        : null;
  const describedBy = [blockedBy === null ? null : reasonId, messageId]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Switch
          aria-describedby={describedBy}
          aria-label={t("switchLabel", { role: row.roleTitle })}
          checked={shownEnabled}
          disabled={blockedBy !== null}
          onCheckedChange={change}
          readOnly={pending}
        />
        <span aria-hidden="true" className="type-control font-medium">
          {pending ? t("pending") : shownEnabled ? t("on") : t("off")}
        </span>
      </div>
      {blockedBy === null ? null : (
        <p className="type-body text-muted-foreground" id={reasonId}>
          {t(`readiness.${blockedBy}`)}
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
  );
}
