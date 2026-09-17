"use client";

import { useId } from "react";

import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  triageActionButtons,
  type TriageActionButtonName,
  type TriageActionDisabledReason,
  type TriageThreadFooter,
} from "../view-model";
import { TriageStatePillBadge } from "./state-pill";

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

function reasonKey(reason: TriageActionDisabledReason): string {
  return reason.kind === "conflict"
    ? `conflict:${reason.changedByDisplayName ?? ""}`
    : reason.kind;
}

export function actionReasonText(
  reason: TriageActionDisabledReason,
  t: Translate,
): string {
  if (reason.kind !== "conflict") return t(`actions.reason.${reason.kind}`);
  return reason.changedByDisplayName === null
    ? t("actions.reason.conflictUnnamed")
    : t("actions.reason.conflict", { name: reason.changedByDisplayName });
}

/** A §F reason line; a conflict carries its Reload. */
export function ActionReasonLine({
  id,
  onReload,
  reason,
}: {
  id: string;
  onReload: () => void;
  reason: TriageActionDisabledReason;
}) {
  const t = useTranslations("Product.Triage");
  return (
    <p
      className="flex flex-wrap items-center gap-x-2 type-caption text-muted-foreground"
      id={id}
    >
      <span>{actionReasonText(reason, t)}</span>
      {reason.kind === "conflict" ? (
        <Button
          className="h-auto px-0"
          onClick={onReload}
          size="sm"
          type="button"
          variant="underlined-link"
        >
          {t("actions.reload")}
        </Button>
      ) : null}
    </p>
  );
}

const disabledButtonClass =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Last, with extra gap, so it never reads as Decline's identical twin. */
const notInterestedButtonClass =
  "ml-4 border-destructive/40 text-destructive hover:text-destructive";

const buttonVariants: Record<TriageActionButtonName, "default" | "outline"> = {
  decline: "outline",
  not_interested: "outline",
  reply: "outline",
  submit: "default",
};

/** TS35: the row is replaced by the outcome, with nothing to press. */
function ClosedFooter({
  footer,
}: {
  footer: Extract<TriageThreadFooter, { kind: "closed" }>;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  return (
    <p className="flex flex-wrap items-center gap-2 type-body">
      <TriageStatePillBadge
        pill={{
          kind: "closed",
          outcome: footer.outcome,
          tone:
            footer.outcome === "submitted"
              ? "success"
              : footer.outcome === "not_interested"
                ? "destructive"
                : "neutral",
        }}
      />
      <span>
        {footer.handledAt === null
          ? t(`actions.closedNoDate.${footer.outcome}`, {
              name: footer.handledByDisplayName ?? t("people.someMember"),
            })
          : t(`actions.closed.${footer.outcome}`, {
              date: format.dateTime(new Date(footer.handledAt), "dayMonth"),
              name: footer.handledByDisplayName ?? t("people.someMember"),
            })}
      </span>
    </p>
  );
}

/**
 * §F, pinned under the thread. Every button is off in phase 1; each stays
 * focusable so its reason, in its description and on a line beneath the row,
 * is reachable by keyboard.
 */
export function ActionRow({
  footer,
  onReload,
}: {
  footer: Exclude<TriageThreadFooter, { kind: "unmatched" }>;
  onReload: () => void;
}) {
  const t = useTranslations("Product.Triage");
  const reasonIdPrefix = useId();

  let content;
  if (footer.kind === "closed") {
    content = <ClosedFooter footer={footer} />;
  } else {
    const reasons = new Map<string, TriageActionDisabledReason>();
    for (const name of triageActionButtons) {
      const button = footer.buttons[name];
      if (!button.enabled) reasons.set(reasonKey(button.reason), button.reason);
    }
    const reasonIds = new Map(
      [...reasons.keys()].map((key, index) => [
        key,
        `${reasonIdPrefix}-${index}`,
      ]),
    );
    content = (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {triageActionButtons.map((name) => {
            const button = footer.buttons[name];
            const reasonId = button.enabled
              ? undefined
              : reasonIds.get(reasonKey(button.reason));
            return (
              <Button
                aria-describedby={reasonId}
                aria-disabled={button.enabled ? undefined : true}
                className={cn(
                  disabledButtonClass,
                  name === "not_interested" && notInterestedButtonClass,
                )}
                key={name}
                type="button"
                variant={buttonVariants[name]}
              >
                {t(`actions.${name}`)}
              </Button>
            );
          })}
          <p className="ml-auto hidden type-caption text-muted-foreground lg:block">
            {t("actions.caption")}
          </p>
        </div>
        {[...reasons.entries()].map(([key, reason]) => (
          <ActionReasonLine
            id={reasonIds.get(key) ?? key}
            key={key}
            onReload={onReload}
            reason={reason}
          />
        ))}
      </div>
    );
  }

  return (
    // A named group, not a region: it sits inside the thread's named section,
    // and no landmark nests in another. It scrolls sideways rather than widen
    // the page when enlarged text outgrows a narrow thread column.
    <div
      role="group"
      aria-label={t("actions.region")}
      data-slot="triage-decisions"
      className="min-w-0 overflow-x-auto border-t border-border bg-background px-4 py-3"
    >
      {content}
    </div>
  );
}
