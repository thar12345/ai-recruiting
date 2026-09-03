"use client";

/**
 * One mailbox as the CPL is typing it: an address and the person behind it.
 * The person is a first and a last name because the sending provider requires
 * both per mailbox and composes the From name from them.
 */
type InboxDraft = {
  firstName: string;
  lastName: string;
  localPart: string;
  signatureText: string;
};

const emptyInboxDraft: InboxDraft = {
  firstName: "",
  lastName: "",
  localPart: "",
  signatureText: "",
};

import { useActionState, useId, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";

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
  type InboxFieldName,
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

const maximumNameLength = 60;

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
  const format = useFormatter();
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
      case "invalid-inbox-fields": {
        const positions = [
          ...new Set(state.inboxFields.map((entry) => entry.position)),
        ].sort((left, right) => left - right);
        message = t("order.feedback.inboxFields", {
          count: positions.length,
          positions: format.list(positions.map((position) => String(position))),
        });
        break;
      }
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
  // Each mailbox is a different person, so a row carries all four fields
  // together. They travel to the action as one JSON value for the same reason:
  // parallel fields can lose their alignment and put one person's name on
  // another's address.
  const [inboxes, setInboxes] = useState<readonly InboxDraft[]>(() => [
    emptyInboxDraft,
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
      inbox.firstName.trim() !== "" &&
      inbox.lastName.trim() !== "" &&
      inbox.signatureText.trim() !== "",
  );
  const canSubmit = normalizedDomain.ok && complete.length === inboxes.length;

  // The action names the row and the field it refused, so the refusal lands
  // on the input the CPL has to fix rather than only in the summary alert.
  function fieldInvalid(index: number, field: InboxFieldName): boolean {
    return (
      state.status === "error" &&
      state.code === "invalid-inbox-fields" &&
      state.inboxFields.some(
        (entry) => entry.position === index + 1 && entry.field === field,
      )
    );
  }

  function updateInbox(index: number, patch: Partial<InboxDraft>): void {
    setInboxes((current) =>
      current.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    );
  }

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
                {inboxes.map((inbox, index) => {
                  const rowId = `${fieldId}-inbox-${String(index)}`;
                  const localPartInvalid = fieldInvalid(index, "localPart");
                  const firstNameInvalid = fieldInvalid(index, "firstName");
                  const lastNameInvalid = fieldInvalid(index, "lastName");
                  const signatureInvalid = fieldInvalid(index, "signatureText");

                  return (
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
                        <FieldLabel htmlFor={`${rowId}-local`}>
                          {t("order.fields.localPartLabel")}
                        </FieldLabel>
                        <div className="flex items-center gap-2">
                          <Input
                            id={`${rowId}-local`}
                            value={inbox.localPart}
                            maxLength={64}
                            aria-invalid={localPartInvalid}
                            aria-describedby={`${rowId}-local-description`}
                            onChange={(event) =>
                              updateInbox(index, {
                                localPart: event.target.value,
                              })
                            }
                            className="min-w-0 flex-1"
                          />
                          <span className="shrink-0 text-sm text-muted-foreground">
                            {t("order.fields.atDomain", {
                              domain: previewDomain,
                            })}
                          </span>
                        </div>
                        <FieldDescription id={`${rowId}-local-description`}>
                          {localPartInvalid
                            ? t("order.fields.localPartInvalid")
                            : t("order.fields.localPartHint")}
                        </FieldDescription>
                      </Field>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field>
                          <FieldLabel htmlFor={`${rowId}-first`}>
                            {t("order.fields.firstName")}
                          </FieldLabel>
                          <Input
                            id={`${rowId}-first`}
                            value={inbox.firstName}
                            maxLength={maximumNameLength}
                            autoComplete="off"
                            aria-invalid={firstNameInvalid}
                            aria-describedby={`${rowId}-first-description`}
                            onChange={(event) =>
                              updateInbox(index, {
                                firstName: event.target.value,
                              })
                            }
                          />
                          <FieldDescription id={`${rowId}-first-description`}>
                            {firstNameInvalid
                              ? t("order.fields.firstNameInvalid")
                              : t("order.fields.firstNameDescription")}
                          </FieldDescription>
                        </Field>

                        <Field>
                          <FieldLabel htmlFor={`${rowId}-last`}>
                            {t("order.fields.lastName")}
                          </FieldLabel>
                          <Input
                            id={`${rowId}-last`}
                            value={inbox.lastName}
                            maxLength={maximumNameLength}
                            autoComplete="off"
                            aria-invalid={lastNameInvalid}
                            aria-describedby={`${rowId}-last-description`}
                            onChange={(event) =>
                              updateInbox(index, {
                                lastName: event.target.value,
                              })
                            }
                          />
                          <FieldDescription id={`${rowId}-last-description`}>
                            {lastNameInvalid
                              ? t("order.fields.lastNameInvalid")
                              : t("order.fields.lastNameDescription")}
                          </FieldDescription>
                        </Field>
                      </div>

                      <Field>
                        <FieldLabel htmlFor={`${rowId}-signature`}>
                          {t("order.fields.signatureLabel")}
                        </FieldLabel>
                        <Input
                          id={`${rowId}-signature`}
                          value={inbox.signatureText}
                          maxLength={2_000}
                          aria-invalid={signatureInvalid}
                          aria-describedby={`${rowId}-signature-description`}
                          onChange={(event) =>
                            updateInbox(index, {
                              signatureText: event.target.value,
                            })
                          }
                        />
                        <FieldDescription id={`${rowId}-signature-description`}>
                          {signatureInvalid
                            ? t("order.fields.signatureInvalid")
                            : t("order.fields.signatureHint")}
                        </FieldDescription>
                      </Field>
                    </li>
                  );
                })}
              </ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={inboxes.length >= maximumRoleInboxes || pending}
                onClick={() =>
                  setInboxes((current) => [...current, emptyInboxDraft])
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
