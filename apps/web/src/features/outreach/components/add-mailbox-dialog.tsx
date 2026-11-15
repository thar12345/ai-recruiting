"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { CircleAlertIcon, LoaderCircleIcon, PlusIcon } from "lucide-react";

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
  emptyMailboxDraft,
  mailboxDraftComplete,
  MailboxFields,
  mailboxFieldInputId,
  type MailboxDraft,
} from "@/features/outreach/components/mailbox-fields";
import { addRoleSendingMailboxAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type InboxFieldName,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";

/**
 * PRD V1-OUT-1. Setting a Role up orders its domain and its first mailboxes
 * together; a second or third mailbox wanted later is this dialog. The domain
 * is fixed — it is the one the Role already has — so the only thing asked for
 * is the mailbox, and the confirmation writes durable intent and an outbox row
 * without reaching a provider.
 */

/**
 * Every refusal that lands on a field. `invalid-inbox-fields` always names at
 * least one, because the Server Action reports a form problem it cannot place
 * as `invalid-order` instead.
 */
const fieldRefusalCodes: ReadonlySet<string> = new Set([
  "inbox-local-part-invalid",
  "invalid-inbox-fields",
  "local-part-taken",
]);

const fieldOrder: readonly InboxFieldName[] = Object.freeze([
  "localPart",
  "firstName",
  "lastName",
  "title",
]);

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
      {pending ? t("addMailbox.confirmPending") : t("addMailbox.confirm")}
    </Button>
  );
}

/**
 * The refusals with nowhere to point. A refusal that names a field is shown on
 * that field instead, because with one mailbox in this dialog a summary saying
 * the same thing six lines below the field is a stutter rather than a second
 * piece of information; the setup dialog keeps its summary because with up to
 * three rows it says which row was refused, which is navigation.
 *
 * Success is not shown here at all: a recorded mailbox closes this dialog and
 * is confirmed by the card, because at three mailboxes the card stops offering
 * the control and unmounts this component.
 */
function AddMailboxFeedback({
  id,
  state,
}: Readonly<{ id: string; state: SendingMutationState }>) {
  const t = useTranslations("Product.Outreach.sending");
  if (state.status !== "error" || fieldRefusalCodes.has(state.code)) {
    return null;
  }

  let message: string;
  switch (state.code) {
    case "domain-not-ready":
      message = t("addMailbox.feedback.domainNotReady");
      break;
    case "too-many-inboxes":
      message = t("addMailbox.feedback.tooManyMailboxes");
      break;
    case "not-found":
      message = t("order.feedback.roleMissing");
      break;
    case "unavailable":
      message = t("feedback.unavailable");
      break;
    default:
      message = t("addMailbox.feedback.invalid");
      break;
  }

  return (
    <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function AddMailboxDialog({
  defaultOpen = false,
  hideTrigger = false,
  onClosed,
  domainName,
  onAdded,
  roleId,
}: Readonly<{
  defaultOpen?: boolean;
  hideTrigger?: boolean;
  onClosed?: () => void;
  domainName: string;
  /**
   * A recorded mailbox may be the Role's third, which stops the card offering
   * this control and unmounts the dialog, so the confirmation is handed to the
   * card rather than shown here.
   */
  onAdded?: () => void;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const [open, setOpen] = useState(defaultOpen);
  const fieldId = useId();
  const feedbackId = useId();
  const [draft, setDraft] = useState<MailboxDraft>(() => emptyMailboxDraft);
  const [submittedDraft, setSubmittedDraft] = useState<MailboxDraft | null>(
    null,
  );
  // One key for one successful intent. A refused attempt keeps its key so a
  // retry cannot duplicate work; a recorded mailbox starts a fresh intent.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [state, action, pending] = useActionState(
    async (previous: SendingMutationState, formData: FormData) => {
      setSubmittedDraft({ ...draft });
      const result = await addRoleSendingMailboxAction(previous, formData);
      if (result.status === "success") {
        setDraft(emptyMailboxDraft);
        setSubmittedDraft(null);
        setIdempotencyKey(crypto.randomUUID());
        onAdded?.();
        setOpen(false);
        onClosed?.();
      }
      return result;
    },
    idleSendingMutationState,
  );

  // An address another mailbox on the domain already holds is a refusal about
  // the address, so it lands on the address field as well as in the summary.
  function fieldIssue(field: InboxFieldName): string | null {
    if (
      state.status !== "error" ||
      submittedDraft === null ||
      draft[field] !== submittedDraft[field]
    )
      return null;
    if (field === "localPart") {
      if (state.code === "local-part-taken") {
        return t("addMailbox.fields.localPartTaken");
      }
      if (state.code === "inbox-local-part-invalid") {
        return t("order.fields.localPartInvalid");
      }
    }
    if (
      state.code !== "invalid-inbox-fields" ||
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
      .querySelector<HTMLInputElement>(
        `#${CSS.escape(mailboxFieldInputId(`${fieldId}-mailbox`, refusedField))}`,
      )
      ?.focus();
  }, [fieldId, refusedField, state]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClosed?.();
      }}
    >
      {!hideTrigger ? (
        <DialogTrigger render={<Button size="sm" variant="outline" />}>
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          {t("addMailbox.trigger")}
        </DialogTrigger>
      ) : null}
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("addMailbox.title")}</DialogTitle>
          <DialogDescription>
            {t("addMailbox.description", { domain: domainName })}
          </DialogDescription>
        </DialogHeader>

        <form action={action} aria-describedby={feedbackId}>
          <input type="hidden" name="roleId" value={roleId} />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotencyKey}
            readOnly
          />
          <FieldGroup>
            <MailboxFields
              disabled={pending}
              domain={domainName}
              draft={draft}
              idPrefix={`${fieldId}-mailbox`}
              issueFor={fieldIssue}
              onChange={(patch) =>
                setDraft((current) => ({ ...current, ...patch }))
              }
            />
            <FieldDescription>
              {t("addMailbox.warmupDescription")}
            </FieldDescription>
          </FieldGroup>

          <input type="hidden" name="localPart" value={draft.localPart} />
          <input type="hidden" name="firstName" value={draft.firstName} />
          <input type="hidden" name="lastName" value={draft.lastName} />
          <input type="hidden" name="title" value={draft.title} />

          <div className="mt-4">
            <AddMailboxFeedback id={feedbackId} state={state} />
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
