"use client";

import { useActionState, useId, useState, type ReactNode } from "react";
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
import {
  resumeEnrollmentAction,
  stopEnrollmentAction,
} from "../member-sending-control-actions";
import {
  idleResumeEnrollmentActionState,
  idleStopEnrollmentActionState,
  type ResumeEnrollmentActionState,
  type StopEnrollmentActionState,
} from "../member-sending-control-state";

type StopAction = (
  previous: StopEnrollmentActionState,
  formData: FormData,
) => Promise<StopEnrollmentActionState>;
type ResumeAction = (
  previous: ResumeEnrollmentActionState,
  formData: FormData,
) => Promise<ResumeEnrollmentActionState>;

const stopErrorKeys = {
  invalid_request: "refusals.invalid",
  not_stoppable: "refusals.notStoppable",
  not_found: "refusals.notFound",
  unavailable: "refusals.unavailable",
} as const;
const resumeErrorKeys = {
  invalid_request: "refusals.invalid",
  mailbox_not_releasable: "refusals.mailboxNotReleasable",
  held: "refusals.held",
  not_paused: "refusals.notPaused",
  not_found: "refusals.notFound",
  unavailable: "refusals.unavailable",
} as const;

export type ResumeEnrollmentDisabledReason =
  | "mailbox_not_releasable"
  | "campaign_paused"
  | "other_hold"
  | "sending_unavailable";

/** Sending-owned handoff. PUB-11 owns mounting this dialog on a Member row. */
export function StopEnrollmentDialog({
  action: submit = stopEnrollmentAction,
  candidateName,
  defaultOpen = false,
  enrollmentId,
  roleId,
  trigger,
}: Readonly<{
  action?: StopAction;
  candidateName: string;
  defaultOpen?: boolean;
  enrollmentId: string;
  roleId: string;
  trigger?: ReactNode;
}>) {
  const t = useTranslations("Product.Outreach.sending.memberControls.stop");
  const [open, setOpen] = useState(defaultOpen);
  const [state, action, pending] = useActionState(
    async (previous: StopEnrollmentActionState, formData: FormData) => {
      const next = await submit(previous, formData);
      if (next.status === "success") setOpen(false);
      return next;
    },
    idleStopEnrollmentActionState,
  );
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger render={<Button size="sm" variant="ghost" />}>
        {trigger ?? t("trigger")}
      </DialogTrigger>
      <DialogContent
        aria-busy={pending}
        closeDisabled={pending}
        closeLabel={t("close")}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{t("title", { name: candidateName })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {state.status === "error" ? (
          <Alert variant="destructive" role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{t(stopErrorKeys[state.code])}</AlertDescription>
          </Alert>
        ) : null}
        <form action={action}>
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="enrollmentId" value={enrollmentId} />
          <DialogFooter>
            <DialogClose
              disabled={pending}
              render={<Button type="button" variant="outline" />}
            >
              {t("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending} variant="destructive">
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {pending ? t("pending") : t("confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Sending-owned handoff. PUB-11 owns mounting this control on a Member row. */
export function ResumeEnrollmentControl({
  action = resumeEnrollmentAction,
  disabledReason = null,
  enrollmentId,
  roleId,
}: Readonly<{
  action?: ResumeAction;
  disabledReason?: ResumeEnrollmentDisabledReason | null;
  enrollmentId: string;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.sending.memberControls.resume");
  const reasonId = useId();
  const [state, submit, pending] = useActionState(
    action,
    idleResumeEnrollmentActionState,
  );

  return (
    <div className="space-y-2">
      {disabledReason === null ? (
        <form action={submit} aria-busy={pending} data-outreach-mutation>
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="enrollmentId" value={enrollmentId} />
          <Button type="submit" size="sm" variant="ghost" disabled={pending}>
            {pending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                data-icon="inline-start"
              />
            ) : null}
            {pending ? t("pending") : t("trigger")}
          </Button>
        </form>
      ) : (
        <>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-disabled="true"
            aria-describedby={reasonId}
          >
            {t("trigger")}
          </Button>
          <p id={reasonId} className="type-caption text-muted-foreground">
            {t(`disabled.${disabledReason}`)}
          </p>
        </>
      )}
      {state.status === "error" ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{t(resumeErrorKeys[state.code])}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
