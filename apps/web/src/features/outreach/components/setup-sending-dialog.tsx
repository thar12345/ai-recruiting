"use client";

/** One mailbox as the CPL is typing it: an address and the person behind it. */
type InboxDraft = {
  localPart: string;
  senderDisplayName: string;
  signatureText: string;
};

import { useActionState, useId, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { maximumRoleInboxes } from "@provena/application";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  Clock3Icon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import { normalizeSendingDomainName } from "@provena/domain";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { setupRoleSendingAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import { type OutreachSendingView } from "@/features/outreach/sending-view-model";

/**
 * PRD V1-OUT-1: the CPL orders the lookalike domain from inside the OS. The
 * confirmation persists the order and appends an outbox row; the provider call
 * is a separate slice, so no registrar is consulted here and the copy says so.
 *
 * `{client}careers.com` is the proposal, not the rule. Nothing below this
 * component constrains the suffix — the schema, `normalizeSendingDomainName`
 * and the Server Action all accept any well-formed hostname — so a client who
 * wants `{client}recruiting.com` is a CPL edit rather than a code change. The
 * field validates against the same normalizer the Server Action re-runs, so a
 * malformed hostname is refused here instead of failing after submission.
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
      {pending ? t("order.confirmPending") : t("order.confirm")}
    </Button>
  );
}

function OrderFeedback({
  id,
  state,
}: Readonly<{ id: string; state: SendingMutationState }>) {
  const t = useTranslations("Product.Outreach.sending");
  if (state.status === "idle" || state.status === "blocked") return null;

  const success = state.status === "success";
  let message: string;
  if (success) {
    message = t("order.feedback.ordered");
  } else {
    switch (state.code) {
      case "domain-already-ordered":
        message = t("order.feedback.domainTaken");
        break;
      case "inbox-local-part-invalid":
        message = t("order.feedback.localPartInvalid");
        break;
      case "inbox-required":
        message = t("order.feedback.inboxRequired");
        break;
      case "not-found":
        message = t("order.feedback.roleMissing");
        break;
      case "unavailable":
        message = t("feedback.unavailable");
        break;
      default:
        message = t("order.feedback.invalid");
        break;
    }
  }

  return (
    <Alert
      id={id}
      variant={success ? "success" : "destructive"}
      role={success ? "status" : "alert"}
      aria-live={success ? "polite" : "assertive"}
    >
      {success ? (
        <CheckCircle2Icon aria-hidden="true" />
      ) : (
        <CircleAlertIcon aria-hidden="true" />
      )}
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function SetupSendingDialog({
  defaultOpen = false,
  view,
}: Readonly<{ defaultOpen?: boolean; view: OutreachSendingView }>) {
  const t = useTranslations("Product.Outreach.sending");
  const [state, action, pending] = useActionState(
    setupRoleSendingAction,
    idleSendingMutationState,
  );
  const fieldId = useId();
  const feedbackId = useId();
  // Each mailbox is a different person, so a row carries all three fields
  // together. They travel to the action as one JSON value for the same reason:
  // parallel fields can lose their alignment and put one person's name on
  // another's address.
  const [inboxes, setInboxes] = useState<readonly InboxDraft[]>(() => [
    { localPart: "", senderDisplayName: "", signatureText: "" },
  ]);
  // One key for the life of this dialog. Re-submitting after a failure reaches
  // the same outbox row rather than ordering a second domain, and a successful
  // order replaces the whole card, so the key never needs to rotate.
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID());

  const [domainName, setDomainName] = useState<string>(
    view.proposedDomainName ?? "",
  );
  // The Server Action re-runs this exact normalizer, so the field refuses what
  // the command would refuse rather than letting the round trip discover it.
  const normalizedDomain = useMemo(
    () => normalizeSendingDomainName(domainName),
    [domainName],
  );
  const domainInvalid = domainName.trim() !== "" && !normalizedDomain.ok;
  const previewDomain = normalizedDomain.ok ? normalizedDomain.value : "";
  const complete = inboxes.filter(
    (inbox) =>
      inbox.localPart.trim() !== "" &&
      inbox.senderDisplayName.trim() !== "" &&
      inbox.signatureText.trim() !== "",
  );
  const canSubmit = normalizedDomain.ok && complete.length === inboxes.length;

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        {t("order.trigger")}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("order.title")}</DialogTitle>
          <DialogDescription>
            {t("order.description", { company: view.companyName })}
          </DialogDescription>
        </DialogHeader>

        <form action={action} aria-describedby={feedbackId}>
          <input type="hidden" name="roleId" value={view.roleId} />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotencyKey}
            readOnly
          />
          <input
            type="hidden"
            name="inboxes"
            value={JSON.stringify(complete)}
            readOnly
          />
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${fieldId}-domain`}>
                {t("order.fields.domain")}
              </FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={`${fieldId}-domain`}
                  name="domainName"
                  value={domainName}
                  onChange={(event) => setDomainName(event.target.value)}
                  disabled={pending}
                  aria-invalid={domainInvalid}
                  aria-describedby={`${fieldId}-domain-description`}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1"
                />
                <Badge variant="secondary">
                  <Clock3Icon data-icon="inline-start" aria-hidden="true" />
                  {t("order.unclaimed")}
                </Badge>
              </div>
              <FieldDescription id={`${fieldId}-domain-description`}>
                {domainInvalid
                  ? t("order.fields.domainInvalid")
                  : t("order.fields.domainDescription")}
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${fieldId}-inbox-0-local`}>
                {t("order.fields.inboxes")}
              </FieldLabel>
              <ul className="flex flex-col gap-3">
                {inboxes.map((inbox, index) => (
                  <li
                    key={index}
                    className="flex flex-col gap-3 rounded-lg border p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        {t("order.fields.mailboxHeading", {
                          position: index + 1,
                        })}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={inboxes.length === 1 || pending}
                        aria-label={t("order.removeInbox", {
                          position: index + 1,
                        })}
                        onClick={() =>
                          setInboxes((current) =>
                            current.filter(
                              (_, entryIndex) => entryIndex !== index,
                            ),
                          )
                        }
                      >
                        <XIcon data-icon="inline-start" aria-hidden="true" />
                      </Button>
                    </div>

                    <Field>
                      <FieldLabel
                        htmlFor={`${fieldId}-inbox-${String(index)}-local`}
                      >
                        {t("order.fields.localPartLabel")}
                      </FieldLabel>
                      <div className="flex items-center gap-2">
                        <Input
                          id={`${fieldId}-inbox-${String(index)}-local`}
                          value={inbox.localPart}
                          maxLength={64}
                          onChange={(event) =>
                            setInboxes((current) =>
                              current.map((entry, entryIndex) =>
                                entryIndex === index
                                  ? { ...entry, localPart: event.target.value }
                                  : entry,
                              ),
                            )
                          }
                          className="min-w-0 flex-1"
                        />
                        <span className="shrink-0 text-sm text-muted-foreground">
                          {t("order.fields.atDomain", {
                            domain: previewDomain,
                          })}
                        </span>
                      </div>
                      <FieldDescription>
                        {t("order.fields.localPartHint")}
                      </FieldDescription>
                    </Field>

                    <Field>
                      <FieldLabel
                        htmlFor={`${fieldId}-inbox-${String(index)}-sender`}
                      >
                        {t("order.fields.sendsAsLabel")}
                      </FieldLabel>
                      <Input
                        id={`${fieldId}-inbox-${String(index)}-sender`}
                        value={inbox.senderDisplayName}
                        maxLength={120}
                        onChange={(event) =>
                          setInboxes((current) =>
                            current.map((entry, entryIndex) =>
                              entryIndex === index
                                ? {
                                    ...entry,
                                    senderDisplayName: event.target.value,
                                  }
                                : entry,
                            ),
                          )
                        }
                      />
                      <FieldDescription>
                        {t("order.fields.sendsAsHint")}
                      </FieldDescription>
                    </Field>

                    <Field>
                      <FieldLabel
                        htmlFor={`${fieldId}-inbox-${String(index)}-signature`}
                      >
                        {t("order.fields.signatureLabel")}
                      </FieldLabel>
                      <Input
                        id={`${fieldId}-inbox-${String(index)}-signature`}
                        value={inbox.signatureText}
                        maxLength={2_000}
                        onChange={(event) =>
                          setInboxes((current) =>
                            current.map((entry, entryIndex) =>
                              entryIndex === index
                                ? {
                                    ...entry,
                                    signatureText: event.target.value,
                                  }
                                : entry,
                            ),
                          )
                        }
                      />
                      <FieldDescription>
                        {t("order.fields.signatureHint")}
                      </FieldDescription>
                    </Field>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={inboxes.length >= maximumRoleInboxes || pending}
                onClick={() =>
                  setInboxes((current) => [
                    ...current,
                    { localPart: "", senderDisplayName: "", signatureText: "" },
                  ])
                }
              >
                <PlusIcon data-icon="inline-start" aria-hidden="true" />
                {t("order.addInbox")}
              </Button>
              <FieldDescription>
                {t("order.fields.inboxesDescription")}
              </FieldDescription>
            </Field>
          </FieldGroup>

          <Alert variant="warning" role="status" className="mt-4">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>{t("order.warmupTitle")}</AlertTitle>
            <AlertDescription>
              {t("order.warmupDescription", {
                days: Math.ceil(view.minimumWarmupHours / 24),
                score: view.minimumHealthScore,
              })}
            </AlertDescription>
          </Alert>

          <div className="mt-4">
            <OrderFeedback id={feedbackId} state={state} />
          </div>

          <DialogFooter className="mt-4">
            <DialogClose render={<Button variant="outline" type="button" />}>
              {t("actions.cancel")}
            </DialogClose>
            <ConfirmButton disabled={!canSubmit} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
