"use client";

import type { ReactNode } from "react";

import { CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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

export type ResumeSendsRefusal =
  | "mailbox_not_halted"
  | "campaign_changed"
  | "unavailable";

export type ResumeSendsDialogProps = Readonly<{
  mailbox: string;
  waitingCandidateCount: number;
  onConfirm: () => void;
  refusal?: ResumeSendsRefusal | null;
  pending?: boolean;
  defaultOpen?: boolean;
  trigger?: ReactNode;
}>;

/**
 * SND-16 handoff used by both the health banner and mailbox card. It emits a
 * user intent only; the route/action and persisted refresh remain with the
 * eventual owner. This control is never a per-candidate Reassign path.
 */
export function ResumeSendsDialog({
  mailbox,
  waitingCandidateCount,
  onConfirm,
  refusal = null,
  pending = false,
  defaultOpen = false,
  trigger,
}: ResumeSendsDialogProps) {
  const t = useTranslations("Product.Outreach.sending.resumeSends");
  const refusalMessage =
    refusal === "mailbox_not_halted"
      ? t("refusals.mailboxNotHalted")
      : refusal === "campaign_changed"
        ? t("refusals.campaignChanged")
        : refusal === "unavailable"
          ? t("refusals.unavailable")
          : null;

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        {trigger ?? t("trigger")}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-md"
        closeDisabled={pending}
        closeLabel={t("close")}
        aria-busy={pending}
      >
        <DialogHeader>
          <DialogTitle>{t("title", { mailbox })}</DialogTitle>
          <DialogDescription>
            {t("description", { count: waitingCandidateCount })}
          </DialogDescription>
        </DialogHeader>

        {refusalMessage ? (
          <Alert variant="destructive" role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{refusalMessage}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <DialogClose
            disabled={pending}
            render={<Button type="button" variant="outline" />}
          >
            {t("cancel")}
          </DialogClose>
          <Button type="button" disabled={pending} onClick={onConfirm}>
            {pending ? (
              <LoaderCircleIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {pending ? t("pending") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
