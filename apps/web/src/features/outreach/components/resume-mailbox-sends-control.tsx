"use client";

import { useActionState, useId, useState } from "react";
import { useFormStatus } from "react-dom";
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
import { idleResumeMailboxSendsActionState } from "../resume-mailbox-sends-action-state";
import { resumeMailboxSendsAction } from "../resume-mailbox-sends-actions";

function Submit() {
  const t = useTranslations("Product.Outreach.sending.resumeSends");
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("pending") : t("confirm")}
    </Button>
  );
}

export function ResumeMailboxSendsControl({
  mailbox,
  roleId,
  runtimeAvailable,
  sendingInboxId,
  waitingCandidateCount,
}: Readonly<{
  mailbox: string;
  roleId: string;
  runtimeAvailable: boolean;
  sendingInboxId: string;
  waitingCandidateCount: number;
}>) {
  const t = useTranslations("Product.Outreach.sending.resumeSends");
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(
    resumeMailboxSendsAction,
    idleResumeMailboxSendsActionState,
  );
  const reasonId = useId();

  if (!runtimeAvailable) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Button
          type="button"
          size="sm"
          aria-disabled="true"
          aria-describedby={reasonId}
          onClick={(event) => event.preventDefault()}
        >
          {t("trigger")}
        </Button>
        <span id={reasonId} className="text-xs text-muted-foreground">
          {t("runtimeUnavailable")}
        </span>
      </div>
    );
  }

  const refusal =
    state.status === "error"
      ? state.code === "not_halted"
        ? t("refusals.mailboxNotHalted")
        : state.code === "not_found"
          ? t("refusals.campaignChanged")
          : t("refusals.unavailable")
      : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        {t("trigger")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{t("title", { mailbox })}</DialogTitle>
          <DialogDescription>
            {t("description", { count: waitingCandidateCount })}
          </DialogDescription>
        </DialogHeader>
        {refusal ? (
          <Alert variant="destructive" role="alert" aria-live="assertive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        ) : null}
        {state.status === "success" ? (
          <Alert variant="success" role="status" aria-live="polite">
            <AlertDescription>{t("accepted")}</AlertDescription>
          </Alert>
        ) : null}
        <form action={action}>
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="sendingInboxId" value={sendingInboxId} />
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("cancel")}
            </DialogClose>
            <Submit />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
