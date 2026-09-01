"use client";

import type { RoleCompanyOption } from "@provena/application";
import {
  isValidOptionalRoleHiringManagerEmail,
  isValidOptionalRoleSchedulingUrl,
} from "@provena/domain";
import { CircleAlertIcon, LoaderCircleIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type FormEvent,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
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
import { Textarea } from "@/components/ui/textarea";
import {
  idleRoleIntakeActionState,
  type RoleIntakeActionState,
  type RoleIntakeField,
} from "@/features/roles/role-intake-action-state";
import {
  createRoleDraftAction,
  searchRoleCompaniesAction,
} from "@/features/roles/role-intake-actions";

const maximumTitleLength = 200;
const maximumNameLength = 200;
const maximumEmailLength = 320;
const maximumJobDescriptionLength = 250_000;
const maximumUrlLength = 2_048;

type DraftValues = Readonly<{
  hiringManagerEmail: string;
  hiringManagerName: string;
  pastedJobDescription: string;
  roleTitle: string;
  schedulingUrl: string;
  weeklyApprovalTarget: string;
}>;

type ClientErrors = Partial<Record<RoleIntakeField, string>>;

const initialValues: DraftValues = Object.freeze({
  hiringManagerEmail: "",
  hiringManagerName: "",
  pastedJobDescription: "",
  roleTitle: "",
  schedulingUrl: "",
  weeklyApprovalTarget: "3",
});

function matchesCompany(company: RoleCompanyOption, query: string): boolean {
  const haystack = `${company.name} ${company.primaryDomain ?? ""}`;
  return haystack
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
}

function ServerFeedback({
  id,
  state,
}: Readonly<{ id: string; state: RoleIntakeActionState }>) {
  const t = useTranslations("Product.Roles.create");
  if (state.status === "idle") return null;

  const message = {
    "company-inactive": t("feedback.companyInactive"),
    "company-not-found": t("feedback.companyNotFound"),
    "idempotency-conflict": t("feedback.idempotencyConflict"),
    "invalid-input": t("feedback.invalidInput"),
    unavailable: t("feedback.unavailable"),
  }[state.code];

  return (
    <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function CreateRoleForm({
  companies,
  onDirty,
  onPendingChange,
  requestClose,
}: Readonly<{
  companies: readonly RoleCompanyOption[];
  onDirty: () => void;
  onPendingChange: (pending: boolean) => void;
  requestClose: () => void;
}>) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Roles.create");
  const fieldPrefix = useId();
  const feedbackId = `${fieldPrefix}-feedback`;
  const [state, action, pending] = useActionState(
    createRoleDraftAction,
    idleRoleIntakeActionState,
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [selectedCompany, setSelectedCompany] =
    useState<RoleCompanyOption | null>(null);
  const [companyOptions, setCompanyOptions] =
    useState<readonly RoleCompanyOption[]>(companies);
  const [companyQuery, setCompanyQuery] = useState("");
  const [companySearchStatus, setCompanySearchStatus] = useState<
    "idle" | "searching" | "unavailable"
  >("idle");
  const [values, setValues] = useState<DraftValues>(initialValues);
  const [touched, setTouched] = useState<ReadonlySet<RoleIntakeField>>(
    () => new Set(),
  );
  const [dismissedServerState, setDismissedServerState] =
    useState<RoleIntakeActionState | null>(null);

  useEffect(() => onPendingChange(pending), [onPendingChange, pending]);

  useEffect(() => {
    const query = companyQuery.trim();
    if (query === "") return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const result = await searchRoleCompaniesAction(query);
          if (cancelled) return;
          if (result.status === "loaded") {
            setCompanyOptions(result.companies);
            setCompanySearchStatus("idle");
          } else {
            setCompanySearchStatus("unavailable");
          }
        } catch {
          if (!cancelled) setCompanySearchStatus("unavailable");
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyQuery]);

  function allErrors(): ClientErrors {
    const errors: ClientErrors = {};
    if (selectedCompany === null) {
      errors.companyId = t("company.required");
    }
    const title = values.roleTitle.trim();
    if (title === "") {
      errors.roleTitle = t("roleTitle.required");
    } else if (title.length > maximumTitleLength) {
      errors.roleTitle = t("roleTitle.tooLong");
    }
    if (values.hiringManagerName.trim().length > maximumNameLength) {
      errors.hiringManagerName = t("managerName.tooLong");
    }
    if (
      values.hiringManagerEmail.trim() !== "" &&
      !isValidOptionalRoleHiringManagerEmail(values.hiringManagerEmail)
    ) {
      errors.hiringManagerEmail = t("managerEmail.invalid");
    }
    if (
      values.pastedJobDescription.trim().length > maximumJobDescriptionLength
    ) {
      errors.pastedJobDescription = t("jd.tooLong");
    }
    if (
      values.schedulingUrl.trim() !== "" &&
      !isValidOptionalRoleSchedulingUrl(values.schedulingUrl)
    ) {
      errors.schedulingUrl = t("scheduling.invalid");
    }
    if (!/^[1-9][0-9]*$/u.test(values.weeklyApprovalTarget)) {
      errors.weeklyApprovalTarget = t("target.invalid");
    } else {
      const target = Number.parseInt(values.weeklyApprovalTarget, 10);
      if (target < 1 || target > 50) {
        errors.weeklyApprovalTarget = t("target.invalid");
      }
    }
    return errors;
  }

  const errors = allErrors();
  const effectiveState =
    dismissedServerState === state ? idleRoleIntakeActionState : state;
  const serverField =
    effectiveState.status === "error" ? effectiveState.field : null;

  function touch(field: RoleIntakeField) {
    setTouched((current) => new Set(current).add(field));
  }

  function dismissServerError(field: RoleIntakeField) {
    if (state.status === "error" && state.field === field) {
      if (
        state.code === "company-inactive" ||
        state.code === "company-not-found"
      ) {
        setIdempotencyKey(crypto.randomUUID());
      }
      setDismissedServerState(state);
    }
  }

  function updateValue(field: keyof DraftValues, value: string) {
    onDirty();
    dismissServerError(field);
    setValues((current) => ({ ...current, [field]: value }));
  }

  function errorFor(field: RoleIntakeField): string | undefined {
    if (serverField === field) {
      return errors[field] ?? t("feedback.invalidInput");
    }
    if (touched.has(field)) return errors[field];
    return undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const nextErrors = allErrors();
    if (Object.keys(nextErrors).length === 0) return;
    event.preventDefault();
    setTouched(
      new Set<RoleIntakeField>([
        "companyId",
        "hiringManagerEmail",
        "hiringManagerName",
        "pastedJobDescription",
        "roleTitle",
        "schedulingUrl",
        "weeklyApprovalTarget",
      ]),
    );
  }

  const companyError = errorFor("companyId");
  const titleError = errorFor("roleTitle");
  const managerNameError = errorFor("hiringManagerName");
  const managerEmailError = errorFor("hiringManagerEmail");
  const jdError = errorFor("pastedJobDescription");
  const schedulingError = errorFor("schedulingUrl");
  const targetError = errorFor("weeklyApprovalTarget");

  return (
    <form
      action={action}
      aria-describedby={
        effectiveState.status === "error" ? feedbackId : undefined
      }
      className="contents"
      noValidate
      onSubmit={handleSubmit}
    >
      <input
        type="hidden"
        name="companyId"
        value={selectedCompany?.companyId ?? ""}
        readOnly
      />
      <input
        type="hidden"
        name="idempotencyKey"
        value={idempotencyKey}
        readOnly
      />
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>

      <ServerFeedback id={feedbackId} state={effectiveState} />

      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={companyError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-company`}>
            {t("company.label")}
          </FieldLabel>
          <Combobox
            disabled={pending}
            filter={matchesCompany}
            isItemEqualToValue={(company, selected) =>
              company.companyId === selected.companyId
            }
            itemToStringLabel={(company) => company.name}
            itemToStringValue={(company) => company.companyId}
            items={companyOptions}
            value={selectedCompany}
            onInputValueChange={(inputValue, details) => {
              if (details.reason === "input-change") {
                onDirty();
                dismissServerError("companyId");
                if (
                  selectedCompany !== null &&
                  inputValue !== selectedCompany.name
                ) {
                  setSelectedCompany(null);
                  touch("companyId");
                }
                setCompanyQuery(inputValue);
                if (inputValue.trim() === "") {
                  setCompanyOptions(companies);
                  setCompanySearchStatus("idle");
                } else {
                  setCompanySearchStatus("searching");
                }
              } else if (
                details.reason === "input-clear" ||
                details.reason === "clear-press"
              ) {
                dismissServerError("companyId");
                setCompanyQuery("");
                setCompanyOptions(companies);
                setCompanySearchStatus("idle");
              }
            }}
            onValueChange={(company) => {
              onDirty();
              dismissServerError("companyId");
              setSelectedCompany(company);
              setCompanyQuery("");
              setCompanySearchStatus("idle");
              touch("companyId");
            }}
          >
            <ComboboxInput
              id={`${fieldPrefix}-company`}
              aria-describedby={
                companyError === undefined
                  ? undefined
                  : `${fieldPrefix}-company-error`
              }
              aria-invalid={companyError !== undefined}
              aria-required="true"
              aria-busy={companySearchStatus === "searching"}
              className="w-full"
              clearLabel={t("company.clearLabel")}
              disabled={pending}
              maxLength={200}
              placeholder={t("company.placeholder")}
              showClear
              triggerLabel={t("company.triggerLabel")}
              onBlur={() => touch("companyId")}
            />
            <ComboboxContent>
              <ComboboxEmpty>
                {companySearchStatus === "searching"
                  ? t("company.searching")
                  : companySearchStatus === "unavailable"
                    ? t("company.searchUnavailable")
                    : t("company.empty")}
              </ComboboxEmpty>
              <ComboboxList>
                {(company: RoleCompanyOption) => (
                  <ComboboxItem key={company.companyId} value={company}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{company.name}</span>
                      {company.primaryDomain === null ? null : (
                        <span className="truncate text-xs text-muted-foreground">
                          {company.primaryDomain}
                        </span>
                      )}
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <FieldError id={`${fieldPrefix}-company-error`}>
            {companyError}
          </FieldError>
        </Field>

        <Field data-invalid={titleError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-title`}>
            {t("roleTitle.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-title`}
            aria-describedby={
              titleError === undefined
                ? undefined
                : `${fieldPrefix}-title-error`
            }
            aria-invalid={titleError !== undefined}
            aria-required="true"
            autoComplete="off"
            disabled={pending}
            maxLength={maximumTitleLength + 1}
            name="roleTitle"
            placeholder={t("roleTitle.placeholder")}
            value={values.roleTitle}
            onBlur={() => touch("roleTitle")}
            onChange={(event) => updateValue("roleTitle", event.target.value)}
          />
          <FieldError id={`${fieldPrefix}-title-error`}>
            {titleError}
          </FieldError>
        </Field>

        <Field data-invalid={managerNameError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-manager-name`}>
            {t("managerName.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-manager-name`}
            aria-describedby={
              managerNameError === undefined
                ? undefined
                : `${fieldPrefix}-manager-name-error`
            }
            aria-invalid={managerNameError !== undefined}
            autoComplete="name"
            disabled={pending}
            maxLength={maximumNameLength + 1}
            name="hiringManagerName"
            value={values.hiringManagerName}
            onBlur={() => touch("hiringManagerName")}
            onChange={(event) =>
              updateValue("hiringManagerName", event.target.value)
            }
          />
          <FieldError id={`${fieldPrefix}-manager-name-error`}>
            {managerNameError}
          </FieldError>
        </Field>

        <Field data-invalid={managerEmailError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-manager-email`}>
            {t("managerEmail.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-manager-email`}
            aria-describedby={
              managerEmailError === undefined
                ? undefined
                : `${fieldPrefix}-manager-email-error`
            }
            aria-invalid={managerEmailError !== undefined}
            autoComplete="email"
            disabled={pending}
            maxLength={maximumEmailLength + 1}
            name="hiringManagerEmail"
            type="email"
            value={values.hiringManagerEmail}
            onBlur={() => touch("hiringManagerEmail")}
            onChange={(event) =>
              updateValue("hiringManagerEmail", event.target.value)
            }
          />
          <FieldError id={`${fieldPrefix}-manager-email-error`}>
            {managerEmailError}
          </FieldError>
        </Field>

        <Field className="sm:col-span-2" data-invalid={jdError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-job-description`}>
            {t("jd.label")}
          </FieldLabel>
          <Textarea
            id={`${fieldPrefix}-job-description`}
            aria-describedby={
              jdError === undefined ? undefined : `${fieldPrefix}-jd-error`
            }
            aria-invalid={jdError !== undefined}
            className="min-h-24"
            disabled={pending}
            maxLength={maximumJobDescriptionLength + 1}
            name="pastedJobDescription"
            placeholder={t("jd.pastePlaceholder")}
            value={values.pastedJobDescription}
            onBlur={() => touch("pastedJobDescription")}
            onChange={(event) =>
              updateValue("pastedJobDescription", event.target.value)
            }
          />
          <FieldDescription>{t("jd.pasteDescription")}</FieldDescription>
          <FieldError id={`${fieldPrefix}-jd-error`}>{jdError}</FieldError>
        </Field>

        <Field data-invalid={schedulingError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-scheduling`}>
            {t("scheduling.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-scheduling`}
            aria-describedby={
              schedulingError === undefined
                ? `${fieldPrefix}-scheduling-description`
                : `${fieldPrefix}-scheduling-description ${fieldPrefix}-scheduling-error`
            }
            aria-invalid={schedulingError !== undefined}
            autoComplete="url"
            disabled={pending}
            maxLength={maximumUrlLength + 1}
            name="schedulingUrl"
            placeholder={t("scheduling.placeholder")}
            type="url"
            value={values.schedulingUrl}
            onBlur={() => touch("schedulingUrl")}
            onChange={(event) =>
              updateValue("schedulingUrl", event.target.value)
            }
          />
          <FieldDescription id={`${fieldPrefix}-scheduling-description`}>
            {t("scheduling.description")}
          </FieldDescription>
          <FieldError id={`${fieldPrefix}-scheduling-error`}>
            {schedulingError}
          </FieldError>
        </Field>

        <Field data-invalid={targetError !== undefined}>
          <FieldLabel htmlFor={`${fieldPrefix}-target`}>
            {t("target.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-target`}
            aria-describedby={
              targetError === undefined
                ? `${fieldPrefix}-target-description`
                : `${fieldPrefix}-target-description ${fieldPrefix}-target-error`
            }
            aria-invalid={targetError !== undefined}
            disabled={pending}
            inputMode="numeric"
            max={50}
            min={1}
            name="weeklyApprovalTarget"
            type="number"
            value={values.weeklyApprovalTarget}
            onBlur={() => touch("weeklyApprovalTarget")}
            onChange={(event) =>
              updateValue("weeklyApprovalTarget", event.target.value)
            }
          />
          <FieldDescription id={`${fieldPrefix}-target-description`}>
            {t("target.description")}
          </FieldDescription>
          <FieldError id={`${fieldPrefix}-target-error`}>
            {targetError}
          </FieldError>
        </Field>
      </FieldGroup>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={requestClose}
        >
          {common("cancel")}
        </Button>
        <Button
          type="submit"
          disabled={pending}
          onPointerDown={(event) => {
            // A blur error can move the mobile footer before click completes.
            event.preventDefault();
          }}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : null}
          {pending ? t("submitting") : t("submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CreateRoleDialog({
  companies,
}: Readonly<{ companies: readonly RoleCompanyOption[] }>) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Roles.create");
  const [open, setOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreTriggerFocus = useRef(false);

  useEffect(() => {
    if (open || !restoreTriggerFocus.current) return;
    restoreTriggerFocus.current = false;
    const frame = requestAnimationFrame(() => triggerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  function resetDraft() {
    setDirty(false);
    setPending(false);
    setDraftVersion((current) => current + 1);
  }

  function closeAndReset() {
    restoreTriggerFocus.current = true;
    setDiscardOpen(false);
    setOpen(false);
    resetDraft();
  }

  function requestClose() {
    if (pending) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    closeAndReset();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setOpen(true);
      return;
    }
    requestClose();
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger render={<Button ref={triggerRef} />}>
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          {t("trigger")}
        </DialogTrigger>
        <DialogContent
          className="sm:max-w-2xl"
          closeDisabled={pending}
          closeLabel={common("close")}
        >
          <CreateRoleForm
            key={draftVersion}
            companies={companies}
            onDirty={() => setDirty(true)}
            onPendingChange={setPending}
            requestClose={requestClose}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent closeLabel={common("close")}>
          <DialogHeader>
            <DialogTitle>{t("discard.title")}</DialogTitle>
            <DialogDescription>{t("discard.description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {t("discard.keepEditing")}
            </DialogClose>
            <Button type="button" variant="destructive" onClick={closeAndReset}>
              {t("discard.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
