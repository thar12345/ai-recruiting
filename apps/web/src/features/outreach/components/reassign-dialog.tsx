"use client";

import { useId, useState, type ReactNode } from "react";

import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

export type ReassignMailboxOption = Readonly<{
  id: string;
  mailbox: string;
  senderName: string;
  sentToday: number;
  allowanceToday: number;
  current: boolean;
  canSend: boolean;
}>;

export type ReassignRefusal =
  "mailbox_unavailable" | "candidate_changed" | "campaign_changed";

export type ReassignDialogProps = Readonly<{
  candidateName: string;
  currentMailbox: string;
  currentSenderName: string;
  refusal?: ReassignRefusal | null;
  defaultOpen?: boolean;
  trigger?: ReactNode;
}> &
  (
    | Readonly<{ mode: "unavailable" }>
    | Readonly<{
        mode: "options";
        deliveredSteps: number;
        totalSteps: number;
        mailboxes: readonly ReassignMailboxOption[] | null;
      }>
  );

function firstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? name;
}

/**
 * SND-16 handoff for Publish's SS33 row. The provider continuation proof has
 * not landed, so this dialog deliberately has no mutation callback and its
 * primary action cannot become enabled. PUB-11 owns where the trigger mounts.
 */
export function ReassignDialog(props: ReassignDialogProps) {
  const {
    candidateName,
    currentMailbox,
    currentSenderName,
    refusal = null,
    defaultOpen = false,
    trigger,
  } = props;
  const t = useTranslations("Product.Outreach.sending.reassign");
  const [selectedMailboxId, setSelectedMailboxId] = useState<string | null>(
    null,
  );
  const [acknowledged, setAcknowledged] = useState(false);
  const capabilityReasonId = useId();
  const acknowledgementId = useId();
  const mailboxes = props.mode === "options" ? props.mailboxes : null;
  const selected =
    mailboxes?.find((mailbox) => mailbox.id === selectedMailboxId) ?? null;

  const refusalMessage =
    refusal === "mailbox_unavailable"
      ? t("refusals.mailboxUnavailable")
      : refusal === "candidate_changed"
        ? t("refusals.candidateChanged")
        : refusal === "campaign_changed"
          ? t("refusals.campaignChanged")
          : null;
  const capabilityMessage =
    props.mode === "unavailable"
      ? t("capabilityUnavailable")
      : t("capabilityUnavailableWithOptions");

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button size="sm" variant="ghost" />}>
        {trigger ?? t("trigger")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{t("title", { name: candidateName })}</DialogTitle>
          <DialogDescription>
            {props.mode === "unavailable"
              ? t("currentSender", {
                  mailbox: currentMailbox,
                  sender: currentSenderName,
                })
              : t("received", {
                  mailbox: currentMailbox,
                  name: candidateName,
                  received: props.deliveredSteps,
                  sender: currentSenderName,
                  total: props.totalSteps,
                })}
          </DialogDescription>
        </DialogHeader>

        {props.mode === "options" ? (
          <fieldset className="space-y-2">
            <legend className="type-label font-semibold">
              {t("mailboxLegend")}
            </legend>
            {mailboxes === null ? (
              <div
                className="space-y-2"
                role="status"
                aria-label={t("loading")}
              >
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <div className="space-y-2">
                {mailboxes.map((mailbox) => {
                  const disabled = mailbox.current || !mailbox.canSend;
                  const reasonId = `${capabilityReasonId}-${mailbox.id}`;
                  return (
                    <label
                      key={mailbox.id}
                      className="flex items-start gap-3 rounded-lg border border-border p-3 has-[:disabled]:bg-muted/50 has-[:disabled]:text-muted-foreground has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
                    >
                      <input
                        type="radio"
                        name="reassign-mailbox"
                        value={mailbox.id}
                        disabled={disabled}
                        checked={selectedMailboxId === mailbox.id}
                        onChange={() => setSelectedMailboxId(mailbox.id)}
                        aria-describedby={disabled ? reasonId : undefined}
                        className="mt-0.5 size-4 accent-primary"
                      />
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="type-control font-semibold">
                          {t("mailboxOption", {
                            allowance: mailbox.allowanceToday,
                            mailbox: mailbox.mailbox,
                            sender: mailbox.senderName,
                            sent: mailbox.sentToday,
                          })}
                        </span>
                        {disabled ? (
                          <span
                            id={reasonId}
                            className="type-caption text-muted-foreground"
                          >
                            {mailbox.current
                              ? t("currentMailbox")
                              : t("unavailableMailbox")}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>
        ) : null}

        {props.mode === "options" ? (
          <label className="flex items-start gap-3 rounded-lg border border-border p-3">
            <Checkbox
              id={acknowledgementId}
              checked={acknowledged}
              onCheckedChange={(checked) => setAcknowledged(checked === true)}
              disabled={selected === null}
            />
            <span className="type-body">
              {selected === null
                ? t("acknowledgementPending")
                : t("acknowledgement", {
                    fromFirstName: firstName(currentSenderName),
                    fromSender: currentSenderName,
                    toSender: selected.senderName,
                  })}
            </span>
          </label>
        ) : null}

        {props.mode === "options" ? (
          <p className="type-caption text-muted-foreground">{t("recorded")}</p>
        ) : null}

        <Alert id={capabilityReasonId} role="status">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{capabilityMessage}</AlertDescription>
        </Alert>

        {refusalMessage ? (
          <Alert variant="destructive" role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{refusalMessage}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          {props.mode === "options" ? (
            <Button
              type="button"
              aria-disabled="true"
              aria-describedby={capabilityReasonId}
              className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
              data-selection-complete={selected !== null && acknowledged}
            >
              {t("confirm")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
