"use client";

import { useId } from "react";

import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import {
  triageActionButtons,
  type TriageActionButtonName,
  type TriageActionDisabledReason,
  type TriageCloseReason,
  type TriageDecisionDialogName,
  type TriageRecordedReasons,
  type TriageThreadFooter,
} from "../view-model";
import { TriageStatePillBadge } from "./state-pill";

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

function reasonKey(reason: TriageActionDisabledReason): string {
  switch (reason.kind) {
    case "conflict":
      return `conflict:${reason.changedByDisplayName ?? ""}`;
    case "already_suppressed":
    case "person_suppressed":
      return `${reason.kind}:${reason.companyName ?? ""}`;
    case "reply_send_disabled":
      return `${reason.kind}:${reason.mailboxAddress ?? ""}`;
    case "linkedin_reply_blocked":
      return `${reason.kind}:${reason.reason}`;
    default:
      return reason.kind;
  }
}

export function actionReasonText(
  reason: TriageActionDisabledReason,
  t: Translate,
): string {
  switch (reason.kind) {
    case "conflict":
      return reason.changedByDisplayName === null
        ? t("actions.reason.conflictUnnamed")
        : t("actions.reason.conflict", { name: reason.changedByDisplayName });
    case "already_suppressed":
      return t("actions.reason.already_suppressed", {
        company: reason.companyName ?? t("people.thisCompany"),
      });
    case "person_suppressed":
      return t("actions.reason.person_suppressed", {
        company: reason.companyName ?? t("people.thisCompany"),
      });
    case "reply_send_disabled":
      return reason.mailboxAddress === null
        ? t("actions.reason.reply_send_disabledNoMailbox")
        : t("actions.reason.reply_send_disabled", {
            address: reason.mailboxAddress,
          });
    case "linkedin_reply_blocked":
      return linkedInReplyBlockText(reason, t);
    default:
      return t(`actions.reason.${reason.kind}`);
  }
}

/** PRO-619: one specific line per reason, never implying a send happened. */
export function linkedInReplyBlockText(
  reason: Extract<
    TriageActionDisabledReason,
    { kind: "linkedin_reply_blocked" }
  >,
  t: Translate,
): string {
  const sender = reason.senderName ?? t("linkedinReply.theOriginalSender");
  switch (reason.reason) {
    case "original_sender_unavailable":
      return t("linkedinReply.blocked.original_sender_unavailable", {
        sender,
      });
    case "sender_incident_open":
      return t("linkedinReply.blocked.sender_incident_open", { sender });
    case "person_suppressed":
      return t("linkedinReply.blocked.person_suppressed", {
        company: reason.companyName ?? t("people.thisCompany"),
      });
    default:
      return t(`linkedinReply.blocked.${reason.reason}`);
  }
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

function closeReasonText(reason: TriageCloseReason, t: Translate): string {
  return reason.kind === "chip"
    ? t(`decisions.chipsInline.${reason.code}`)
    : reason.text;
}

/** Decision 8: every chip and the whole of the Member's words. */
function RecordedReasons({ reasons }: { reasons: TriageRecordedReasons }) {
  const t = useTranslations("Product.Triage");
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            className="h-auto px-0"
            size="sm"
            type="button"
            variant="underlined-link"
          />
        }
      >
        {t("actions.viewReasons")}
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverHeader>
          <PopoverTitle className="type-overlay-title">
            {t("actions.reasonsTitle")}
          </PopoverTitle>
        </PopoverHeader>
        {reasons.chips.length === 0 ? null : (
          <ul className="flex list-disc flex-col gap-1 pl-5 type-body">
            {reasons.chips.map((chip, index) => (
              <li key={`${index}:${chip.kind}`}>
                {chip.kind === "standard"
                  ? t(`decisions.chips.${chip.code}`)
                  : chip.label}
              </li>
            ))}
          </ul>
        )}
        {reasons.text === null ? null : (
          <p className="type-body break-words whitespace-pre-wrap">
            {reasons.text}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** TS35: the row is replaced by the outcome, with only View reasons to press. */
function ClosedFooter({
  footer,
  awaitingClientDelivery,
}: {
  footer: Extract<TriageThreadFooter, { kind: "closed" }>;
  awaitingClientDelivery: boolean;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const name = footer.handledByDisplayName ?? t("people.someMember");
  const date =
    footer.handledAt === null
      ? null
      : format.dateTime(new Date(footer.handledAt), "dayMonth");
  let text: string;
  if (footer.outcome === "submitted" && !awaitingClientDelivery) {
    text =
      date === null
        ? t("actions.submittedReceiptNoDate", { name })
        : t("actions.submittedReceipt", { name, date });
  } else if (
    footer.reason !== null &&
    (footer.outcome === "declined" || footer.outcome === "not_interested")
  ) {
    const reason = closeReasonText(footer.reason, t);
    text =
      date === null
        ? t(`actions.closedWithReasonNoDate.${footer.outcome}`, {
            name,
            reason,
          })
        : t(`actions.closedWithReason.${footer.outcome}`, {
            date,
            name,
            reason,
          });
  } else {
    text =
      date === null
        ? t(`actions.closedNoDate.${footer.outcome}`, { name })
        : t(`actions.closed.${footer.outcome}`, { date, name });
  }
  return (
    <div className="flex flex-wrap items-center gap-2 type-body">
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
      <p className="min-w-0 break-words">{text}</p>
      {footer.recordedReasons === null ? null : (
        <RecordedReasons reasons={footer.recordedReasons} />
      )}
    </div>
  );
}

/**
 * §F, pinned under the thread. A disabled button stays focusable so its
 * reason, in its description and on a line beneath the row, is reachable by
 * keyboard. Submit, Decline and Not interested open their dialogs; Reply opens
 * the inline composer (§J).
 */
export function ActionRow({
  footer,
  awaitingClientDelivery = true,
  onDecide,
  onReload,
  onReply,
}: {
  footer: Exclude<TriageThreadFooter, { kind: "unmatched" }>;
  /** The delivery projection supersedes the original phase-1 receipt suffix. */
  awaitingClientDelivery?: boolean;
  /** Absent where no decision can be offered: the unmatched workspace. */
  onDecide?: (
    decision: TriageDecisionDialogName,
    trigger: HTMLButtonElement,
  ) => void;
  onReload: () => void;
  /** Absent where Reply is never offered. */
  onReply?: (trigger: HTMLButtonElement) => void;
}) {
  const t = useTranslations("Product.Triage");
  const reasonIdPrefix = useId();

  let content;
  if (footer.kind === "closed") {
    content = (
      <ClosedFooter
        footer={footer}
        awaitingClientDelivery={awaitingClientDelivery}
      />
    );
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
                onClick={(event) => {
                  if (!button.enabled) return;
                  if (name === "reply") onReply?.(event.currentTarget);
                  else onDecide?.(name, event.currentTarget);
                }}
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
