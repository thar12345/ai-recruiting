"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { CircleAlertIcon, LoaderCircleIcon, PencilIcon } from "lucide-react";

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
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import {
  mailboxDraftComplete,
  mailboxFieldInputId,
  MailboxFields,
  type MailboxDraft,
} from "@/features/outreach/components/mailbox-fields";
import { updateSendingInboxIdentityAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type InboxFieldName,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import type { OutreachInboxView } from "@/features/outreach/sending-view-model";

/**
 * PRD V1-OUT-3. A misspelled name or a title that reads wrong is worth
 * correcting while the mailbox has never sent; afterwards it is a matter of
 * record and this dialog is not offered at all. The address is shown rather
 * than asked for, because the provider created that account.
 */

function ConfirmButton({ disabled }: Readonly<{ disabled: boolean }>) {
  const t = useTranslations("Product.Outreach.sending");
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={disabled || pending}>
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("editMailbox.confirmPending") : t("editMailbox.confirm")}
    </Button>
  );
}

const fieldRefusalCodes: ReadonlySet<string> = new Set([
  "invalid-inbox-fields",
]);

/** The address is fixed here, so no refusal can land on it. */
const fieldOrder: readonly InboxFieldName[] = Object.freeze([
  "firstName",
  "lastName",
  "title",
]);

/**
 * Refusals only, and only those with no field of their own to sit on. A saved
 * correction closes this dialog and is confirmed by the card, which is where
 * the new name is now rendered.
 */
function EditMailboxFeedback({
  id,
  state,
}: Readonly<{ id: string; state: SendingMutationState }>) {
  const t = useTranslations("Product.Outreach.sending");
  if (state.status !== "error" || fieldRefusalCodes.has(state.code)) {
    return null;
  }

  let message: string;
  switch (state.code) {
    case "mailbox-has-sent":
      message = t("editMailbox.feedback.hasSent");
      break;
    case "mailbox-conflict":
      message = t("editMailbox.feedback.conflict");
      break;
    case "mailbox-not-found":
      message = t("editMailbox.feedback.missing");
      break;
    case "unavailable":
      message = t("feedback.unavailable");
      break;
    default:
      message = t("editMailbox.feedback.invalid");
      break;
  }

  return (
    <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function EditMailboxDialog({
  defaultOpen = false,
  domainName,
  inbox,
  roleId,
}: Readonly<{
  defaultOpen?: boolean;
  domainName: string;
  inbox: OutreachInboxView;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const [open, setOpen] = useState(defaultOpen);
  const fieldId = useId();
  const feedbackId = useId();
  const [draft, setDraft] = useState<MailboxDraft>(() => ({
    firstName: inbox.firstName,
    lastName: inbox.lastName,
    localPart: inbox.localPart,
    title: inbox.title,
  }));
  const [submittedDraft, setSubmittedDraft] = useState<MailboxDraft | null>(
    null,
  );
  const [conflictAcknowledged, setConflictAcknowledged] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: SendingMutationState, formData: FormData) => {
      setSubmittedDraft({ ...draft });
      const result = await updateSendingInboxIdentityAction(previous, formData);
      if (result.status === "success") {
        setSubmittedDraft(null);
        setOpen(false);
      } else if (
        result.status === "error" &&
        result.code === "mailbox-conflict"
      ) {
        setConflictAcknowledged(false);
      }
      return result;
    },
    idleSendingMutationState,
  );
  const conflictNeedsReview =
    state.status === "error" &&
    state.code === "mailbox-conflict" &&
    !conflictAcknowledged;
  const shownDraft: MailboxDraft = conflictNeedsReview
    ? {
        firstName: inbox.firstName,
        lastName: inbox.lastName,
        localPart: inbox.localPart,
        title: inbox.title,
      }
    : draft;

  function fieldIssue(field: InboxFieldName): string | null {
    if (
      state.status !== "error" ||
      state.code !== "invalid-inbox-fields" ||
      submittedDraft === null ||
      shownDraft[field] !== submittedDraft[field] ||
      !state.inboxFields.some((entry) => entry.field === field)
    ) {
      return null;
    }
    switch (field) {
      case "firstName":
        return t("order.fields.firstNameInvalid");
      case "lastName":
        return t("order.fields.lastNameInvalid");
      case "localPart":
        return t("order.fields.localPartInvalid");
      case "title":
        return t("order.fields.titleInvalid");
    }
  }

  const refusedField =
    state.status === "error" && fieldRefusalCodes.has(state.code)
      ? (fieldOrder.find((field) => fieldIssue(field) !== null) ?? null)
      : null;

  // A refusal shown only on its field would otherwise never be announced: the
  // description is read when the input takes focus, not when the form returns.
  // Moving focus to the field both announces the reason and puts the cursor
  // where the fix is. `state` is a fresh object per submission, so the same
  // refusal twice running still moves focus the second time.
  useEffect(() => {
    if (refusedField === null) return;
    document
      .querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `#${CSS.escape(mailboxFieldInputId(`${fieldId}-mailbox`, refusedField))}`,
      )
      ?.focus();
  }, [fieldId, refusedField, state]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="ghost" />}>
        <PencilIcon data-icon="inline-start" aria-hidden="true" />
        {t("editMailbox.trigger", { mailbox: inbox.email })}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("editMailbox.title")}</DialogTitle>
          <DialogDescription>
            {t("editMailbox.description", { mailbox: inbox.email })}
          </DialogDescription>
        </DialogHeader>

        <form action={action} aria-describedby={feedbackId}>
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="sendingInboxId" value={inbox.id} />
          <input
            type="hidden"
            name="expectedFirstName"
            value={inbox.firstName}
          />
          <input type="hidden" name="expectedLastName" value={inbox.lastName} />
          <input type="hidden" name="expectedTitle" value={inbox.title} />
          <FieldGroup>
            <MailboxFields
              addressFixed
              disabled={pending}
              domain={domainName}
              draft={shownDraft}
              idPrefix={`${fieldId}-mailbox`}
              issueFor={fieldIssue}
              onChange={(patch) => {
                setDraft({ ...shownDraft, ...patch });
                setConflictAcknowledged(true);
              }}
            />
            <FieldDescription>
              {t("editMailbox.syncDescription")}
            </FieldDescription>
          </FieldGroup>

          <input type="hidden" name="firstName" value={shownDraft.firstName} />
          <input type="hidden" name="lastName" value={shownDraft.lastName} />
          <input type="hidden" name="title" value={shownDraft.title} />

          <div className="mt-4">
            <EditMailboxFeedback id={feedbackId} state={state} />
          </div>

          <DialogFooter className="mt-4">
            <DialogClose render={<Button variant="outline" type="button" />}>
              {t("actions.cancel")}
            </DialogClose>
            <ConfirmButton disabled={!mailboxDraftComplete(draft)} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
