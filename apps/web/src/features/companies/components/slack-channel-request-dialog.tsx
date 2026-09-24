"use client";

import {
  useActionState,
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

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
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  idleSlackChannelActionState,
  normalizeSlackChannelName,
  slackChannelNamePattern,
  slackInviteEmailPattern,
  type SlackChannelActionErrorCode,
  type SlackChannelActionState,
  type SlackChannelFormField,
} from "@/features/companies/slack-channel-action-state";
import {
  requestSlackChannelAction,
  resendSlackInvitationAction,
} from "@/features/companies/slack-channel-actions";

/**
 * `connect` creates a Company's first channel, `replace` retires the live one
 * and creates another, and `resend` sends the invitation again on the channel
 * that exists. All three share one form; the third locks the name, because
 * the channel already has one, and posts the address only when it was
 * changed, so the command sends to the stored one otherwise.
 */
export type SlackChannelRequestMode = "connect" | "replace" | "resend";

export type SlackChannelRequestDialogProps = Readonly<{
  channelId: string | null;
  companyId: string;
  companyName: string;
  companySlug: string;
  defaultEmail: string;
  defaultName: string;
  defaultOpen?: boolean;
  mode: SlackChannelRequestMode;
  /** Called once a request is recorded; a refusal stays in the dialog. */
  onRequested?: (state: SlackChannelActionState) => void;
  /** Controlled by the parent when there is no trigger, as from a menu item. */
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  trigger?: ReactElement;
  triggerLabel?: ReactNode;
}>;

type Draft = Readonly<{ channelName: string; inviteEmail: string }>;
type FieldErrors = Readonly<
  Partial<Record<SlackChannelFormField, SlackChannelActionErrorCode>>
>;

const fieldOrder: readonly SlackChannelFormField[] = [
  "channelName",
  "inviteEmail",
];

function validateField(
  field: SlackChannelFormField,
  value: string,
): SlackChannelActionErrorCode | undefined {
  if (field === "channelName") {
    return slackChannelNamePattern.test(normalizeSlackChannelName(value))
      ? undefined
      : "name-invalid";
  }
  return slackInviteEmailPattern.test(value.trim())
    ? undefined
    : "email-invalid";
}

export function SlackChannelRequestDialog({
  channelId,
  companyId,
  companyName,
  companySlug,
  defaultEmail,
  defaultName,
  defaultOpen = false,
  mode,
  onOpenChange,
  onRequested,
  open: controlledOpen,
  trigger,
  triggerLabel,
}: SlackChannelRequestDialogProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company.slack");
  const fieldId = useId();
  const errorId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = controlledOpen ?? uncontrolledOpen;
  const [draft, setDraft] = useState<Draft>({
    channelName: defaultName,
    inviteEmail: defaultEmail,
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // One key for one successful intent: a refused attempt keeps its key so a
  // retry cannot duplicate work, and a recorded request starts a fresh one.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const nameLocked = mode === "resend";

  const [state, submit, pending] = useActionState(
    async (previous: SlackChannelActionState, formData: FormData) => {
      const result =
        mode === "resend"
          ? await resendSlackInvitationAction(previous, formData)
          : await requestSlackChannelAction(previous, formData);
      if (result.status === "success") {
        setIdempotencyKey(crypto.randomUUID());
        changeOpen(false);
        onRequested?.(result);
      }
      return result;
    },
    idleSlackChannelActionState,
  );

  const serverFieldError: FieldErrors =
    state.status === "error" && state.field !== null
      ? { [state.field]: state.code }
      : {};
  const shownErrors: FieldErrors = { ...serverFieldError, ...fieldErrors };
  const summaryCode =
    state.status === "error" && state.field === null ? state.code : null;

  // A refusal about a field is announced by moving focus to it, which also
  // puts the cursor where the fix is.
  useEffect(() => {
    if (state.status !== "error" || state.field === null) return;
    document
      .querySelector<HTMLInputElement>(
        `#${CSS.escape(`${fieldId}-${state.field}`)}`,
      )
      ?.focus();
  }, [fieldId, state]);

  function changeOpen(nextOpen: boolean) {
    setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
    if (nextOpen) {
      setDraft({ channelName: defaultName, inviteEmail: defaultEmail });
      setFieldErrors({});
    }
  }

  function validateOnBlur(field: SlackChannelFormField) {
    if (nameLocked && field === "channelName") return;
    const code = validateField(field, draft[field]);
    setFieldErrors((current) => {
      const next = { ...current };
      if (code === undefined) delete next[field];
      else next[field] = code;
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const errors: Partial<
      Record<SlackChannelFormField, SlackChannelActionErrorCode>
    > = {};
    for (const field of fieldOrder) {
      if (nameLocked && field === "channelName") continue;
      const code = validateField(field, draft[field]);
      if (code !== undefined) errors[field] = code;
    }
    setFieldErrors(errors);
    const first = fieldOrder.find((field) => errors[field] !== undefined);
    if (first === undefined) return;
    event.preventDefault();
    const invalid = event.currentTarget.elements.namedItem(first);
    if (invalid instanceof HTMLElement) invalid.focus();
  }

  function fieldProps(field: SlackChannelFormField) {
    const code = shownErrors[field];
    return {
      "aria-describedby":
        code === undefined
          ? `${fieldId}-${field}-hint`
          : `${fieldId}-${field}-error`,
      "aria-invalid": code !== undefined,
      disabled: pending,
      id: `${fieldId}-${field}`,
      // A resend posts the address through the hidden field above, blank when
      // it is the stored one, so the command keeps rather than rewrites it.
      name: nameLocked && field === "inviteEmail" ? "inviteEmailDraft" : field,
      onBlur: () => validateOnBlur(field),
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        setDraft((current) => ({ ...current, [field]: event.target.value })),
      readOnly: nameLocked && field === "channelName",
      value: draft[field],
    } as const;
  }

  const title =
    mode === "connect"
      ? t("dialog.connectTitle", { company: companyName })
      : mode === "replace"
        ? t("dialog.replaceTitle", { company: companyName })
        : t("dialog.resendTitle");

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {trigger === undefined ? null : (
        <DialogTrigger render={trigger}>{triggerLabel}</DialogTrigger>
      )}
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {mode === "replace"
              ? t("dialog.replaceNote")
              : mode === "resend"
                ? t("dialog.resendNote", { name: defaultName })
                : t("description", { company: companyName })}
          </DialogDescription>
        </DialogHeader>

        <form
          action={submit}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit}
        >
          <input type="hidden" name="companySlug" value={companySlug} />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotencyKey}
            readOnly
          />
          {mode === "resend" ? (
            <>
              <input type="hidden" name="channelId" value={channelId ?? ""} />
              <input
                type="hidden"
                name="inviteEmail"
                value={
                  draft.inviteEmail.trim() === defaultEmail
                    ? ""
                    : draft.inviteEmail
                }
                readOnly
              />
            </>
          ) : (
            <>
              <input type="hidden" name="companyId" value={companyId} />
              <input
                type="hidden"
                name="replacesChannelId"
                value={mode === "replace" ? (channelId ?? "") : ""}
              />
            </>
          )}
          <FieldGroup>
            <Field data-invalid={shownErrors.channelName !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-channelName`}>
                {t("dialog.name")}
              </FieldLabel>
              <Input
                {...fieldProps("channelName")}
                autoComplete="off"
                spellCheck={false}
              />
              {shownErrors.channelName === undefined ? (
                <FieldDescription id={`${fieldId}-channelName-hint`}>
                  {t("dialog.nameHint")}
                </FieldDescription>
              ) : (
                <FieldError id={`${fieldId}-channelName-error`}>
                  {t(`errors.${shownErrors.channelName}`)}
                </FieldError>
              )}
            </Field>
            <Field data-invalid={shownErrors.inviteEmail !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-inviteEmail`}>
                {t("dialog.email")}
              </FieldLabel>
              <Input
                {...fieldProps("inviteEmail")}
                autoComplete="off"
                inputMode="email"
              />
              {shownErrors.inviteEmail === undefined ? (
                <FieldDescription id={`${fieldId}-inviteEmail-hint`}>
                  {t("dialog.emailHint", { company: companyName })}
                </FieldDescription>
              ) : (
                <FieldError id={`${fieldId}-inviteEmail-error`}>
                  {t(`errors.${shownErrors.inviteEmail}`)}
                </FieldError>
              )}
            </Field>
          </FieldGroup>

          {summaryCode === null ? null : (
            <Alert variant="destructive" id={errorId} role="alert">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{t(`errors.${summaryCode}`)}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>
              {common("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending
                ? t("dialog.submitting")
                : mode === "resend"
                  ? t("dialog.submitResend")
                  : t("dialog.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
