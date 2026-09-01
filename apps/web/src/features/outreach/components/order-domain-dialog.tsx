"use client";

import { useActionState, useId, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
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
import { Textarea } from "@/components/ui/textarea";
import { orderSendingDomainAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import {
  additionalProposedInboxLocalParts,
  type OutreachSendingView,
} from "@/features/outreach/sending-view-model";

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

export function OrderDomainDialog({
  defaultOpen = false,
  view,
}: Readonly<{ defaultOpen?: boolean; view: OutreachSendingView }>) {
  const t = useTranslations("Product.Outreach.sending");
  const [state, action, pending] = useActionState(
    orderSendingDomainAction,
    idleSendingMutationState,
  );
  const fieldId = useId();
  const feedbackId = useId();
  const [localParts, setLocalParts] = useState<readonly string[]>(
    view.proposedInboxLocalParts,
  );
  // One key for the life of this dialog. Re-submitting after a failure reaches
  // the same outbox row rather than ordering a second domain, and a successful
  // order replaces the whole card, so the key never needs to rotate.
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID());

  const nextSuggestion = useMemo(
    () =>
      additionalProposedInboxLocalParts.find(
        (candidate) => !localParts.includes(candidate),
      ) ?? null,
    [localParts],
  );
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
  const canSubmit =
    normalizedDomain.ok &&
    localParts.length > 0 &&
    view.proposedSenderDisplayName !== "";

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
            name="localParts"
            value={localParts.join(",")}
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
              <FieldLabel htmlFor={`${fieldId}-inbox-0`}>
                {t("order.fields.inboxes")}
              </FieldLabel>
              <ul className="flex flex-col gap-2">
                {localParts.map((localPart, index) => (
                  <li key={localPart} className="flex items-center gap-2">
                    <Input
                      id={`${fieldId}-inbox-${String(index)}`}
                      value={`${localPart}@${previewDomain}`}
                      readOnly
                      className="min-w-0 flex-1"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={localParts.length === 1 || pending}
                      aria-label={t("order.removeInbox", { localPart })}
                      onClick={() =>
                        setLocalParts((current) =>
                          current.filter((entry) => entry !== localPart),
                        )
                      }
                    >
                      <XIcon data-icon="inline-start" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={nextSuggestion === null || pending}
                onClick={() =>
                  setLocalParts((current) =>
                    nextSuggestion === null
                      ? current
                      : [...current, nextSuggestion],
                  )
                }
              >
                <PlusIcon data-icon="inline-start" aria-hidden="true" />
                {t("order.addInbox")}
              </Button>
              <FieldDescription>
                {t("order.fields.inboxesDescription")}
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${fieldId}-sender`}>
                {t("order.fields.sendsAs")}
              </FieldLabel>
              <Input
                id={`${fieldId}-sender`}
                name="senderDisplayName"
                defaultValue={view.proposedSenderDisplayName}
                maxLength={120}
                required
              />
              <FieldDescription>
                {view.hiringManagerName === null
                  ? t("order.fields.sendsAsFallback", {
                      company: view.companyName,
                    })
                  : t("order.fields.sendsAsDescription", {
                      manager: view.hiringManagerName,
                    })}
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor={`${fieldId}-signature`}>
                {t("order.fields.signature")}
              </FieldLabel>
              <Textarea
                id={`${fieldId}-signature`}
                name="signatureText"
                defaultValue={view.proposedSignatureText}
                maxLength={2000}
                required
              />
              <FieldDescription>
                {t("order.fields.signatureDescription")}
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
