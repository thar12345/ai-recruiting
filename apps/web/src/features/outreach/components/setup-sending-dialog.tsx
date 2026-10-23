"use client";

import { useActionState, useId, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";

import { maximumRoleInboxes } from "@provena/application";
import {
  BanIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleHelpIcon,
  Clock3Icon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import {
  isSendingForwardingDomainSelfReference,
  normalizeSendingDomainName,
  normalizeSendingForwardingDomain,
} from "@provena/domain";
import { loadSendingDomainSuggestions } from "@/features/outreach/sending-domain-suggestions";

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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CompanyDomainSendingForm } from "./company-domain-sending-form";
import { Input } from "@/components/ui/input";
import {
  emptyMailboxDraft,
  MailboxFields,
  type MailboxDraft,
} from "@/features/outreach/components/mailbox-fields";
import {
  checkSendingDomainAction,
  setupRoleSendingAction,
} from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type InboxFieldName,
  type SendingMailboxRefusalReason,
  type SendingMutationState,
  type SendingOrderNote,
  type SendingOrderRefusalReason,
} from "@/features/outreach/sending-action-state";
import { type OutreachSendingView } from "@/features/outreach/sending-view-model";

/**
 * PRD V1-OUT-1: the CPL orders the lookalike domain from inside the OS. The
 * provider is consulted only through the workflows app: once when
 * the CPL leaves the domain field, and once as a whole-order simulation when
 * they confirm. Never per keystroke — the provider allows thirty domain checks
 * a minute across the account. The confirmation persists the order and appends
 * an outbox row; the order itself is placed by a later worker. Taken domains
 * load optional suggestions separately without holding the availability result.
 *
 * `{client}careers.com` is the proposal, not the rule. Nothing below this
 * component constrains the suffix — the schema, `normalizeSendingDomainName`
 * and the Server Action all accept any well-formed hostname — so a client who
 * wants `{client}recruiting.com` is a CPL edit rather than a code change. The
 * field validates against the same normalizer the Server Action re-runs, so a
 * malformed hostname is refused here instead of failing after submission.
 */

type DomainAvailability =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "checking" }>
  | Readonly<{ status: "available" }>
  | Readonly<{
      status: "taken";
      suggestions: readonly string[];
      suggestionsPending: boolean;
    }>
  | Readonly<{ status: "restricted" }>
  | Readonly<{ status: "unverified" }>;

const idleAvailability: DomainAvailability = Object.freeze({ status: "idle" });

/** A domain-level simulation refusal lands on the domain field. */
const domainRefusalReasons: ReadonlySet<SendingOrderRefusalReason> = new Set([
  "domain_invalid",
  "domain_restricted",
  "domain_unavailable",
]);

/** Which input a refused mailbox lands on. */
function fieldForRefusal(reason: SendingMailboxRefusalReason): InboxFieldName {
  switch (reason) {
    case "first_name_required":
      return "firstName";
    case "last_name_required":
      return "lastName";
    case "other":
    case "prefix_invalid":
      return "localPart";
  }
}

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

function AvailabilityBadge({
  availability,
}: Readonly<{ availability: DomainAvailability }>) {
  const t = useTranslations("Product.Outreach.sending.order.availability");
  switch (availability.status) {
    case "idle":
      return null;
    case "checking":
      return (
        <Badge variant="secondary">
          <LoaderCircleIcon
            data-icon="inline-start"
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
          {t("checking")}
        </Badge>
      );
    case "available":
      return (
        <Badge variant="success">
          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          {t("available")}
        </Badge>
      );
    case "taken":
      return (
        <Badge variant="destructive">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("taken")}
        </Badge>
      );
    case "restricted":
      return (
        <Badge variant="destructive">
          <BanIcon data-icon="inline-start" aria-hidden="true" />
          {t("restricted")}
        </Badge>
      );
    case "unverified":
      return (
        <Badge variant="warning">
          <CircleHelpIcon data-icon="inline-start" aria-hidden="true" />
          {t("unverified")}
        </Badge>
      );
  }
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
      case "invalid-forwarding-domain":
        message = t("order.fields.forwardingInvalid");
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
      case "order-refused":
        switch (state.reason) {
          case "domain_invalid":
            message = t("order.refusal.domainInvalid");
            break;
          case "domain_restricted":
            message = t("order.refusal.domainRestricted");
            break;
          case "domain_unavailable":
            message = t("order.refusal.domainUnavailable");
            break;
          case "payment_failed":
            message = t("order.refusal.paymentFailed");
            break;
          case "unsupported":
            message = t("order.refusal.unsupported");
            break;
          case "mailbox_invalid": {
            const positions = [
              ...new Set(state.mailboxes.map((entry) => entry.position)),
            ].sort((left, right) => left - right);
            message =
              positions.length === 0
                ? t("order.feedback.invalid")
                : t("order.refusal.mailboxInvalid", {
                    count: positions.length,
                    positions: format.list(
                      positions.map((position) => String(position)),
                    ),
                  });
            break;
          }
        }
        break;
      case "not-found":
        message = t("order.feedback.roleMissing");
        break;
      // Both are races rather than mistakes: the Role was set up in another
      // tab, or a mailbox was added to it while this dialog was open. Saying
      // which one happened tells the CPL to reload rather than retype.
      case "role-already-set-up":
        message = t("order.feedback.roleAlreadySetUp");
        break;
      case "too-many-inboxes":
        message = t("order.feedback.tooManyInboxes");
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
  onOrdered,
  prefilledMailboxes,
  view,
}: Readonly<{
  defaultOpen?: boolean;
  /**
   * A recorded order re-renders the card into its ordered state, which
   * unmounts this dialog, so anything the CPL must still read about the order
   * is handed to the card rather than shown here.
   */
  onOrdered?: (note: SendingOrderNote | null) => void;
  /**
   * The mailboxes a just-retired domain carried. Choosing a different domain
   * after a refused order should cost the CPL the domain name only, not every
   * person they had already described.
   */
  prefilledMailboxes?: readonly MailboxDraft[];
  view: OutreachSendingView;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const [domainMode, setDomainMode] = useState<"new" | "existing">("new");
  const [existingPending, setExistingPending] = useState(false);
  // The field the simulation refused belongs to the domain that was submitted;
  // once the CPL edits the name the refusal no longer describes the field.
  const [submittedDomain, setSubmittedDomain] = useState<string | null>(null);
  const [submittedInboxes, setSubmittedInboxes] = useState<
    readonly MailboxDraft[] | null
  >(null);
  const [state, action, pending] = useActionState(
    async (previous: SendingMutationState, formData: FormData) => {
      const domain = formData.get("domainName");
      setSubmittedDomain(typeof domain === "string" ? domain : null);
      const postedInboxes = formData.get("inboxes");
      try {
        setSubmittedInboxes(
          typeof postedInboxes === "string"
            ? (JSON.parse(postedInboxes) as readonly MailboxDraft[])
            : null,
        );
      } catch {
        setSubmittedInboxes(null);
      }
      const result = await setupRoleSendingAction(previous, formData);
      if (result.status === "success" && result.code === "domain-ordered") {
        onOrdered?.(result.note);
      }
      return result;
    },
    idleSendingMutationState,
  );
  const fieldId = useId();
  const feedbackId = useId();
  // Each mailbox is a different person, so a row carries all four fields
  // together. They travel to the action as one JSON value for the same reason:
  // parallel fields can lose their alignment and put one person's name on
  // another's address.
  const [inboxes, setInboxes] = useState<readonly MailboxDraft[]>(() =>
    prefilledMailboxes === undefined || prefilledMailboxes.length === 0
      ? [emptyMailboxDraft]
      : prefilledMailboxes.map((mailbox) => ({ ...mailbox })),
  );
  // One key for the life of this dialog. Re-submitting after a failure reaches
  // the same outbox row rather than ordering a second domain, and a successful
  // order replaces the whole card, so the key never needs to rotate.
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID());

  const [domainName, setDomainName] = useState<string>(
    view.proposedDomainName ?? "",
  );
  const [forwardingDomain, setForwardingDomain] = useState(
    normalizeSendingForwardingDomain(view.companyPrimaryDomain) ?? "",
  );
  const [forwardingTouched, setForwardingTouched] = useState(false);
  const normalizedForwardingDomain =
    normalizeSendingForwardingDomain(forwardingDomain);
  const domainInputRef = useRef<HTMLInputElement>(null);
  const [availability, setAvailability] =
    useState<DomainAvailability>(idleAvailability);
  // The newest check wins: an answer for a name the CPL has since replaced is
  // dropped rather than shown against the current one.
  const checkSequence = useRef(0);
  // What the field already knows about a name. A settled verdict is not asked
  // for again on every blur; only an unverified one is worth retrying, because
  // the provider may be back. A name already being checked is not asked for
  // twice either: confirming disables this field, which blurs it a second
  // time, and the provider allows thirty domain checks a minute across the
  // account.
  const lastCheck = useRef<Readonly<{
    domain: string;
    state: "checking" | "retryable" | "settled";
  }> | null>(null);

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
      inbox.title.trim() !== "",
  );
  const domainRefused =
    availability.status === "taken" || availability.status === "restricted";
  // A check in flight is not a reason to hold the order. Pressing confirm is
  // what blurs the field, so a control that goes inert while the check it just
  // started runs swallows the click that started it and says nothing (PRO-38).
  // Confirming during a check loses nothing: the Server Action simulates the
  // whole order and reports its refusals per field. A settled `taken` or
  // `restricted` verdict is a refusal with a message attached, so it still
  // holds the order.
  const forwardingIsSelf =
    normalizedDomain.ok &&
    isSendingForwardingDomainSelfReference(
      normalizedForwardingDomain,
      normalizedDomain.value,
    );
  const forwardingInvalid =
    normalizedForwardingDomain === null || forwardingIsSelf;
  const canSubmit =
    normalizedDomain.ok &&
    complete.length === inboxes.length &&
    !domainRefused &&
    !forwardingInvalid;

  const domainRefusal =
    state.status === "error" &&
    state.code === "order-refused" &&
    domainRefusalReasons.has(state.reason) &&
    submittedDomain === domainName
      ? state.reason
      : null;

  async function checkDomain(candidate: string): Promise<void> {
    const normalized = normalizeSendingDomainName(candidate);
    if (!normalized.ok) return;
    if (
      lastCheck.current?.domain === normalized.value &&
      lastCheck.current.state !== "retryable"
    ) {
      return;
    }
    const sequence = ++checkSequence.current;
    lastCheck.current = { domain: normalized.value, state: "checking" };
    setAvailability({ status: "checking" });
    let verdict: Awaited<ReturnType<typeof checkSendingDomainAction>>;
    try {
      verdict = await checkSendingDomainAction(normalized.value);
    } catch {
      verdict = { outcome: "unverified" };
    }
    if (sequence !== checkSequence.current) return;
    lastCheck.current = {
      domain: normalized.value,
      state:
        verdict.outcome === "unverified" || verdict.outcome === "invalid"
          ? "retryable"
          : "settled",
    };
    switch (verdict.outcome) {
      case "available":
      case "restricted":
      case "unverified":
        setAvailability({ status: verdict.outcome });
        break;
      case "taken":
        setAvailability({
          status: "taken",
          suggestions: verdict.suggestions,
          suggestionsPending: verdict.suggestions.length === 0,
        });
        if (verdict.suggestions.length === 0) {
          const suggestions = await loadSendingDomainSuggestions(
            normalized.value,
          );
          if (sequence !== checkSequence.current) return;
          setAvailability({
            status: "taken",
            suggestions,
            suggestionsPending: false,
          });
        }
        break;
      case "invalid":
        setAvailability(idleAvailability);
        break;
    }
  }

  function changeDomain(value: string): void {
    setDomainName(value);
    const normalized = normalizeSendingDomainName(value);
    if (!normalized.ok || lastCheck.current?.domain !== normalized.value) {
      lastCheck.current = null;
      checkSequence.current += 1;
      setAvailability(idleAvailability);
    }
  }

  function applySuggestion(suggestion: string): void {
    setDomainName(suggestion);
    domainInputRef.current?.focus();
    void checkDomain(suggestion);
  }

  function domainDescription(): string {
    if (domainInvalid) return t("order.fields.domainInvalid");
    switch (domainRefusal) {
      case "domain_invalid":
        return t("order.refusal.domainInvalid");
      case "domain_restricted":
        return t("order.refusal.domainRestricted");
      case "domain_unavailable":
        return t("order.refusal.domainUnavailable");
      case null:
        break;
    }
    switch (availability.status) {
      case "available":
        return t("order.availability.availableDescription");
      case "taken":
        if (availability.suggestionsPending) {
          return t("order.availability.takenLoadingSuggestions");
        }
        return availability.suggestions.length === 0
          ? t("order.availability.takenNoSuggestions")
          : t("order.availability.takenDescription");
      case "restricted":
        return t("order.availability.restrictedDescription");
      case "unverified":
        return t("order.availability.unverifiedDescription");
      case "checking":
      case "idle":
        return t("order.fields.domainDescription");
    }
  }

  // The action names the row and the field it refused, so the refusal lands
  // on the input the CPL has to fix rather than only in the summary alert.
  function fieldIssue(index: number, field: InboxFieldName): string | null {
    if (
      state.status !== "error" ||
      submittedInboxes?.[index]?.[field] !== inboxes[index]?.[field]
    )
      return null;
    if (
      state.code === "invalid-inbox-fields" &&
      state.inboxFields.some(
        (entry) => entry.position === index + 1 && entry.field === field,
      )
    ) {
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
    if (state.code === "order-refused") {
      const refusal = state.mailboxes.find(
        (entry) =>
          entry.position === index + 1 &&
          fieldForRefusal(entry.reason) === field,
      );
      switch (refusal?.reason) {
        case "first_name_required":
          return t("order.refusal.mailbox.firstNameRequired");
        case "last_name_required":
          return t("order.refusal.mailbox.lastNameRequired");
        case "prefix_invalid":
          return t("order.refusal.mailbox.prefixInvalid");
        case "other":
          return t("order.refusal.mailbox.other");
        case undefined:
          return null;
      }
    }
    return null;
  }

  function updateInbox(index: number, patch: Partial<MailboxDraft>): void {
    setInboxes((current) =>
      current.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    );
  }

  const suggestions =
    availability.status === "taken" ? availability.suggestions : [];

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
            {domainMode === "new"
              ? t("order.description", { company: view.companyName })
              : t("reuse.description", { company: view.companyName })}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={domainMode}
          onValueChange={(value) => {
            if (value === "new" || value === "existing") setDomainMode(value);
          }}
        >
          <TabsList
            aria-label={t("reuse.modeLabel")}
            className="w-full group-data-horizontal/tabs:h-auto sm:group-data-horizontal/tabs:h-8"
          >
            <TabsTrigger
              value="new"
              className="min-w-0 whitespace-normal"
              disabled={pending || existingPending}
            >
              {t("reuse.newDomain")}
            </TabsTrigger>
            <TabsTrigger
              value="existing"
              className="min-w-0 whitespace-normal"
              disabled={pending || existingPending}
            >
              {t("reuse.existingDomain")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="existing">
            <CompanyDomainSendingForm
              roleId={view.roleId}
              onOrdered={() => onOrdered?.(null)}
              onPendingChange={setExistingPending}
            />
          </TabsContent>
          <TabsContent value="new">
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
                      ref={domainInputRef}
                      id={`${fieldId}-domain`}
                      name="domainName"
                      value={domainName}
                      onChange={(event) => changeDomain(event.target.value)}
                      onBlur={() => void checkDomain(domainName)}
                      disabled={pending}
                      aria-invalid={
                        domainInvalid || domainRefused || domainRefusal !== null
                      }
                      aria-describedby={`${fieldId}-domain-description`}
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-0 flex-1"
                    />
                    <span role="status" aria-live="polite" aria-atomic="true">
                      <AvailabilityBadge availability={availability} />
                    </span>
                  </div>
                  <FieldDescription id={`${fieldId}-domain-description`}>
                    {domainDescription()}
                  </FieldDescription>
                  {suggestions.length > 0 ? (
                    <div
                      role="group"
                      aria-labelledby={`${fieldId}-suggestions`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <span
                        id={`${fieldId}-suggestions`}
                        className="text-sm text-muted-foreground"
                      >
                        {t("order.availability.suggestionsLabel")}
                      </span>
                      {suggestions.map((suggestion) => (
                        <Button
                          key={suggestion}
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          aria-label={t("order.availability.useSuggestion", {
                            domain: suggestion,
                          })}
                          onClick={() => applySuggestion(suggestion)}
                        >
                          {suggestion}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </Field>

                <Field>
                  <FieldLabel htmlFor={`${fieldId}-forwarding`}>
                    {t("order.fields.forwardingDomain")}
                  </FieldLabel>
                  <Input
                    id={`${fieldId}-forwarding`}
                    name="forwardingDomain"
                    value={forwardingDomain}
                    onChange={(event) =>
                      setForwardingDomain(event.target.value)
                    }
                    onBlur={() => {
                      setForwardingTouched(true);
                      if (normalizedForwardingDomain !== null)
                        setForwardingDomain(normalizedForwardingDomain);
                    }}
                    disabled={pending}
                    aria-invalid={forwardingInvalid && forwardingTouched}
                    aria-describedby={`${fieldId}-forwarding-description`}
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                  <FieldDescription id={`${fieldId}-forwarding-description`}>
                    {forwardingInvalid && forwardingTouched
                      ? forwardingIsSelf
                        ? t("order.fields.forwardingSelf")
                        : t("order.fields.forwardingInvalid")
                      : t("order.fields.forwardingDescription")}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor={`${fieldId}-inbox-0-local`}>
                    {t("order.fields.inboxes")}
                  </FieldLabel>
                  <ul className="flex flex-col gap-3">
                    {inboxes.map((inbox, index) => {
                      const rowId = `${fieldId}-inbox-${String(index)}`;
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
                              <XIcon
                                data-icon="inline-start"
                                aria-hidden="true"
                              />
                            </Button>
                          </div>

                          <MailboxFields
                            domain={previewDomain}
                            draft={inbox}
                            idPrefix={rowId}
                            issueFor={(field) => fieldIssue(index, field)}
                            onChange={(patch) => updateInbox(index, patch)}
                          />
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
                      setInboxes((current) => [...current, emptyMailboxDraft])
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
                <DialogClose
                  render={<Button variant="outline" type="button" />}
                >
                  {t("actions.cancel")}
                </DialogClose>
                <ConfirmButton disabled={!canSubmit} />
              </DialogFooter>
            </form>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
