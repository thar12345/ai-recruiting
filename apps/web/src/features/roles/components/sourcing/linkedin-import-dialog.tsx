"use client";

import { useActionState, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, UserPlusIcon, LoaderCircleIcon } from "lucide-react";

import {
  linkedInImportMaximumUrls,
  parseLinkedInImportUrls,
} from "@provena/domain";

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
import { Textarea } from "@/components/ui/textarea";
import { importLinkedInProfilesAction } from "@/features/roles/linkedin-import-actions";
import {
  idleLinkedInImportActionState,
  type LinkedInImportActionErrorCode,
  type LinkedInImportActionState,
} from "@/features/roles/linkedin-import-action-state";
import { useSourcingPollHold } from "./sourcing-status-poller";

const errorKeys = {
  "checklist-required": "checklistRequired",
  conflict: "conflict",
  "import-active": "importActive",
  invalid: "invalid",
  "not-approved": "notApproved",
  "not-found": "notFound",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-inactive": "roleInactive",
  "role-locked": "roleLocked",
  unavailable: "unavailable",
} as const satisfies Record<LinkedInImportActionErrorCode, string>;

/**
 * "Import LinkedIn profiles". The Member pastes profile URLs; each line is
 * checked here and again by the action, and nothing is requested until every
 * line is a profile address. Submitting only records the request: the worker
 * fetches and evaluates each profile, and the Imports card shows what became
 * of every URL. Nothing is approved, published or sent by importing.
 *
 * `initialUrls` pre-fills the paste for "Retry failed", which re-submits only
 * the failed URLs as a new import; the people who already succeeded are not
 * fetched again.
 */
export function LinkedInImportDialog({
  disabled = false,
  initialUrls = [],
  retryCount = null,
  roleId,
  threadId,
}: Readonly<{
  disabled?: boolean;
  initialUrls?: readonly string[];
  /** Set for "Retry failed": the trigger names how many URLs it retries. */
  retryCount?: number | null;
  roleId: string;
  threadId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.linkedinImport");
  const common = useTranslations("Product.Common");
  const fieldId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  // Controlled: React resets an uncontrolled form field when its action ends,
  // which would discard a paste the Member still needs after a refusal.
  const [urls, setUrls] = useState(initialUrls.join("\n"));
  // One key per submission attempt: a submit that is repeated unchanged (a lost
  // response, a double click) replays the same request, and any edit starts a
  // new one.
  const idempotencyKey = useRef<string | null>(null);
  const [state, formAction, pending] = useActionState(
    async (
      previous: LinkedInImportActionState,
      formData: FormData,
    ): Promise<LinkedInImportActionState> => {
      const parsed = parseLinkedInImportUrls(
        String(formData.get("urls") ?? ""),
      );
      if (parsed.rejected.length > 0 || parsed.accepted.length === 0) {
        return Object.freeze({
          empty: parsed.accepted.length === 0 && parsed.rejected.length === 0,
          rejections: parsed.rejected,
          status: "rejected" as const,
        });
      }
      idempotencyKey.current ??= crypto.randomUUID();
      formData.set("idempotencyKey", idempotencyKey.current);
      const result = await importLinkedInProfilesAction(previous, formData);
      if (result.status === "queued") {
        idempotencyKey.current = null;
        setOpen(false);
      }
      return result;
    },
    idleLinkedInImportActionState,
  );
  useSourcingPollHold(pending);

  const rejections = state.status === "rejected" ? state.rejections : [];
  const empty = state.status === "rejected" && state.empty;
  const invalid = state.status === "rejected";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            disabled={disabled}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <UserPlusIcon aria-hidden="true" data-icon="inline-start" />
        {retryCount === null
          ? t("action")
          : t("card.retry", { count: retryCount })}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={t("dialog.close")}>
        <DialogHeader>
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>
            {retryCount === null
              ? t("dialog.description")
              : t("dialog.retryDescription")}
          </DialogDescription>
        </DialogHeader>

        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <input name="roleId" type="hidden" value={roleId} />
          <input name="threadId" type="hidden" value={threadId} />
          <FieldGroup>
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor={`${fieldId}-urls`}>
                {t("dialog.label")}
              </FieldLabel>
              <Textarea
                aria-describedby={invalid ? errorId : `${fieldId}-hint`}
                aria-invalid={invalid}
                autoComplete="off"
                id={`${fieldId}-urls`}
                name="urls"
                onChange={(event) => {
                  idempotencyKey.current = null;
                  setUrls(event.target.value);
                }}
                placeholder={t("dialog.placeholder")}
                rows={8}
                spellCheck={false}
                value={urls}
              />
              <FieldDescription id={`${fieldId}-hint`}>
                {t("dialog.hint", { max: linkedInImportMaximumUrls })}
              </FieldDescription>
            </Field>
          </FieldGroup>

          {invalid ? (
            <FieldError id={errorId} role="alert">
              {empty ? (
                <p>{t("validation.empty")}</p>
              ) : (
                <ul className="flex list-none flex-col gap-1 p-0">
                  {rejections.map((rejection, index) => (
                    <li key={`${rejection.line}-${index}`}>
                      {rejection.reason === "over_limit"
                        ? t("validation.overLimit", {
                            line: rejection.line,
                            max: linkedInImportMaximumUrls,
                          })
                        : t("validation.invalidLine", {
                            line: rejection.line,
                          })}
                    </li>
                  ))}
                </ul>
              )}
            </FieldError>
          ) : null}

          {state.status === "error" ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>
                {t(`errors.${errorKeys[state.code]}`)}
              </AlertDescription>
            </Alert>
          ) : null}

          <Alert role="note">
            <AlertDescription>{t("dialog.consequence")}</AlertDescription>
          </Alert>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {common("cancel")}
            </DialogClose>
            <Button disabled={pending} type="submit">
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {pending ? t("dialog.submitting") : t("dialog.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
