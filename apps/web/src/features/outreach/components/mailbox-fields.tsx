"use client";

import { useTranslations } from "next-intl";

import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { InboxFieldName } from "@/features/outreach/sending-action-state";

/**
 * One mailbox as the CPL is typing it: an address and the person behind it.
 * The person is a first and a last name because the sending provider requires
 * both per mailbox and composes the From name from them.
 */
export type MailboxDraft = {
  firstName: string;
  lastName: string;
  localPart: string;
  signatureText: string;
};

export const emptyMailboxDraft: MailboxDraft = {
  firstName: "",
  lastName: "",
  localPart: "",
  signatureText: "",
};

const maximumNameLength = 60;
const maximumLocalPartLength = 64;
const maximumSignatureLength = 2_000;

const fieldInputSuffixes: Readonly<Record<InboxFieldName, string>> =
  Object.freeze({
    firstName: "first",
    lastName: "last",
    localPart: "local",
    signatureText: "signature",
  });

/**
 * The id of one field's input. Exported so a caller that must move focus to a
 * refused field asks this module for the id rather than rebuilding it, which
 * would let the two drift apart silently.
 */
export function mailboxFieldInputId(
  idPrefix: string,
  field: InboxFieldName,
): string {
  return `${idPrefix}-${fieldInputSuffixes[field]}`;
}

/**
 * The four fields one mailbox is made of, shared by setting a Role's sending
 * up and by adding a mailbox to a domain it already has. One component so the
 * two dialogs cannot drift into asking for the same person differently.
 *
 * The caller supplies the message rather than a flag, because the two dialogs
 * refuse a field for different reasons: setup can be refused by the provider's
 * simulation, and adding a mailbox can be refused because another mailbox on
 * the domain already holds the address. This component decides only where a
 * refusal appears, never what it says.
 *
 * The address and the signature carry a standing hint, so their description
 * slot is always present and the refusal replaces the hint. The two names do
 * not: their labels already say what they are, so the slot exists only when
 * there is something wrong, and the input points at it only then.
 *
 * An already-ordered mailbox shows its address instead of offering it: the
 * provider created that account and a recipient may already have replied to
 * it, so only the person behind it can still be corrected.
 */
export function MailboxFields({
  addressFixed = false,
  disabled = false,
  domain,
  draft,
  idPrefix,
  issueFor,
  onChange,
}: Readonly<{
  /** True once the address exists at the provider and can only be read. */
  addressFixed?: boolean;
  disabled?: boolean;
  /** The domain the address will sit on, shown after the @ as a preview. */
  domain: string;
  draft: MailboxDraft;
  idPrefix: string;
  issueFor: (field: InboxFieldName) => string | null;
  onChange: (patch: Partial<MailboxDraft>) => void;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const localPartIssue = issueFor("localPart");
  const firstNameIssue = issueFor("firstName");
  const lastNameIssue = issueFor("lastName");
  const signatureIssue = issueFor("signatureText");
  const localId = mailboxFieldInputId(idPrefix, "localPart");
  const firstId = mailboxFieldInputId(idPrefix, "firstName");
  const lastId = mailboxFieldInputId(idPrefix, "lastName");
  const signatureId = mailboxFieldInputId(idPrefix, "signatureText");

  return (
    <>
      <Field>
        {addressFixed ? (
          <>
            <span className="text-sm font-medium">
              {t("order.fields.localPartLabel")}
            </span>
            <p className="text-sm text-muted-foreground">
              {t("order.fields.mailboxAddress", {
                domain,
                localPart: draft.localPart,
              })}
            </p>
            <FieldDescription>
              {t("editMailbox.fields.addressFixed")}
            </FieldDescription>
          </>
        ) : (
          <>
            <FieldLabel htmlFor={localId}>
              {t("order.fields.localPartLabel")}
            </FieldLabel>
            <div className="flex items-center gap-2">
              <Input
                id={localId}
                value={draft.localPart}
                disabled={disabled}
                maxLength={maximumLocalPartLength}
                aria-invalid={localPartIssue !== null}
                aria-describedby={`${localId}-description`}
                onChange={(event) =>
                  onChange({ localPart: event.target.value })
                }
                className="min-w-0 flex-1"
              />
              <span className="shrink-0 text-sm text-muted-foreground">
                {t("order.fields.atDomain", { domain })}
              </span>
            </div>
            <FieldDescription id={`${localId}-description`}>
              {localPartIssue ?? t("order.fields.localPartHint")}
            </FieldDescription>
          </>
        )}
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={firstId}>
            {t("order.fields.firstName")}
          </FieldLabel>
          <Input
            id={firstId}
            value={draft.firstName}
            disabled={disabled}
            maxLength={maximumNameLength}
            autoComplete="off"
            aria-invalid={firstNameIssue !== null}
            {...(firstNameIssue === null
              ? {}
              : { "aria-describedby": `${firstId}-description` })}
            onChange={(event) => onChange({ firstName: event.target.value })}
          />
          {firstNameIssue === null ? null : (
            <FieldDescription id={`${firstId}-description`}>
              {firstNameIssue}
            </FieldDescription>
          )}
        </Field>

        <Field>
          <FieldLabel htmlFor={lastId}>{t("order.fields.lastName")}</FieldLabel>
          <Input
            id={lastId}
            value={draft.lastName}
            disabled={disabled}
            maxLength={maximumNameLength}
            autoComplete="off"
            aria-invalid={lastNameIssue !== null}
            {...(lastNameIssue === null
              ? {}
              : { "aria-describedby": `${lastId}-description` })}
            onChange={(event) => onChange({ lastName: event.target.value })}
          />
          {lastNameIssue === null ? null : (
            <FieldDescription id={`${lastId}-description`}>
              {lastNameIssue}
            </FieldDescription>
          )}
        </Field>
      </div>

      <Field>
        <FieldLabel htmlFor={signatureId}>
          {t("order.fields.signatureLabel")}
        </FieldLabel>
        {/*
          A sign-off runs to more than one line - a name, then a title or a
          company - so the field is one. A single-line input would drop the
          line breaks out of a stored signature the moment it was shown.
        */}
        <Textarea
          id={signatureId}
          value={draft.signatureText}
          disabled={disabled}
          maxLength={maximumSignatureLength}
          rows={2}
          aria-invalid={signatureIssue !== null}
          aria-describedby={`${signatureId}-description`}
          onChange={(event) => onChange({ signatureText: event.target.value })}
        />
        <FieldDescription id={`${signatureId}-description`}>
          {signatureIssue ?? t("order.fields.signatureHint")}
        </FieldDescription>
      </Field>
    </>
  );
}

/** True when every field of a mailbox draft has been filled in. */
export function mailboxDraftComplete(draft: MailboxDraft): boolean {
  return (
    draft.localPart.trim() !== "" &&
    draft.firstName.trim() !== "" &&
    draft.lastName.trim() !== "" &&
    draft.signatureText.trim() !== ""
  );
}
