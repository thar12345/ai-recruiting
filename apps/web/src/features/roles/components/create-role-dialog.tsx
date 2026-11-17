"use client";

import {
  maximumSuppressionCsvBytes,
  type RoleCompanyOption,
} from "@provena/application";
import {
  isValidOptionalRoleCompanyPrimaryDomain,
  isValidOptionalRoleHiringManagerEmail,
  isValidOptionalRoleJobDescriptionUrl,
  isValidOptionalRoleSchedulingUrl,
  isValidRoleCompanyName,
  roleWeeklyApprovalTargetDefault,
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
import { Checkbox } from "@/components/ui/checkbox";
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
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
const maximumCompanyDomainLength = 253;
// What the opt-in checkbox posts; the database accepts only these two.
const allowedTrainingUse = "allowed";
const deniedTrainingUse = "denied";

type CompanyPickerItem =
  | Readonly<{ company: RoleCompanyOption; kind: "existing" }>
  | Readonly<{ kind: "new" }>;

const addNewCompanyItem = Object.freeze({ kind: "new" as const });
const addNewCompanyValue = "add-new-company";

type DraftValues = Readonly<{
  hiringManagerEmail: string;
  hiringManagerName: string;
  jobDescriptionUrl: string;
  newCompanyDomain: string;
  newCompanyName: string;
  pastedJobDescription: string;
  roleTitle: string;
  schedulingUrl: string;
  weeklyApprovalTarget: string;
}>;

type ClientErrors = Partial<Record<RoleIntakeField, string>>;

const initialValues: DraftValues = Object.freeze({
  hiringManagerEmail: "",
  hiringManagerName: "",
  jobDescriptionUrl: "",
  newCompanyDomain: "",
  newCompanyName: "",
  pastedJobDescription: "",
  roleTitle: "",
  schedulingUrl: "",
  weeklyApprovalTarget: String(roleWeeklyApprovalTargetDefault),
});

function matchesCompany(company: RoleCompanyOption, query: string): boolean {
  const haystack = `${company.name} ${company.primaryDomain ?? ""}`;
  return haystack
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
}

function matchesCompanyPickerItem(
  item: CompanyPickerItem,
  query: string,
): boolean {
  return item.kind === "new" || matchesCompany(item.company, query);
}

function ServerFeedback({
  id,
  state,
}: Readonly<{ id: string; state: RoleIntakeActionState }>) {
  const t = useTranslations("Product.Roles.create");
  if (state.status === "idle" || state.field === "jobDescription") return null;

  let message: string;
  switch (state.code) {
    case "company-already-exists":
      message = t("feedback.companyAlreadyExists");
      break;
    case "company-inactive":
      message = t("feedback.companyInactive");
      break;
    case "company-not-found":
      message = t("feedback.companyNotFound");
      break;
    case "idempotency-conflict":
      message = t("feedback.idempotencyConflict");
      break;
    case "invalid-input":
      message = t("feedback.invalidInput");
      break;
    case "csv-format":
      message = t("suppressionCsv.errors.format", { row: state.row ?? 0 });
      break;
    case "csv-headers":
      message = t("suppressionCsv.errors.headers");
      break;
    case "csv-empty":
      message = t("suppressionCsv.errors.empty");
      break;
    case "csv-too-large":
      message = t("suppressionCsv.errors.tooLarge");
      break;
    case "csv-invalid-name":
      message = t("suppressionCsv.errors.invalidName", { row: state.row ?? 0 });
      break;
    case "csv-invalid-email":
      message = t("suppressionCsv.errors.invalidEmail", {
        row: state.row ?? 0,
      });
      break;
    case "csv-invalid-linkedin":
      message = t("suppressionCsv.errors.invalidLinkedin", {
        row: state.row ?? 0,
      });
      break;
    case "csv-identifier-required":
      message = t("suppressionCsv.errors.identifierRequired", {
        row: state.row ?? 0,
      });
      break;
    case "unavailable":
      message = t("feedback.unavailable");
      break;
    default:
      return null;
  }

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
  const [companyKind, setCompanyKind] = useState<"existing" | "new">(
    "existing",
  );
  const [selectedCompany, setSelectedCompany] =
    useState<RoleCompanyOption | null>(null);
  const [companyOptions, setCompanyOptions] =
    useState<readonly RoleCompanyOption[]>(companies);
  const [companyQuery, setCompanyQuery] = useState("");
  const [companySearchStatus, setCompanySearchStatus] = useState<
    "idle" | "searching" | "unavailable"
  >("idle");
  const [jobDescriptionMode, setJobDescriptionMode] = useState<
    "pasted_text" | "url"
  >("pasted_text");
  const [values, setValues] = useState<DraftValues>(initialValues);
  // Unchecked records the client as denied: training use needs an explicit yes.
  const [trainingUseAllowed, setTrainingUseAllowed] = useState(false);
  const [suppressionCsvSize, setSuppressionCsvSize] = useState<number | null>(
    null,
  );
  const [touched, setTouched] = useState<ReadonlySet<RoleIntakeField>>(
    () => new Set(),
  );
  const [dismissedServerState, setDismissedServerState] =
    useState<RoleIntakeActionState | null>(null);
  const handledJobDescriptionFailure = useRef<RoleIntakeActionState | null>(
    null,
  );
  const companyInputRef = useRef<HTMLInputElement>(null);
  const newCompanyNameRef = useRef<HTMLInputElement>(null);
  const pastedJobDescriptionRef = useRef<HTMLTextAreaElement>(null);

  const companyPickerItems: readonly CompanyPickerItem[] = [
    ...companyOptions.map((company) =>
      Object.freeze({ company, kind: "existing" as const }),
    ),
    ...(companySearchStatus === "idle" ? [addNewCompanyItem] : []),
  ];
  const selectedCompanyPickerItem: CompanyPickerItem | null =
    companyKind === "new"
      ? addNewCompanyItem
      : selectedCompany === null
        ? null
        : Object.freeze({ company: selectedCompany, kind: "existing" });

  useEffect(() => onPendingChange(pending), [onPendingChange, pending]);

  useEffect(() => {
    if (companyKind !== "new") return;

    let focusFrame: number | undefined;
    // The modal restores its popup one frame after the focused combobox unmounts.
    const modalRestoreFrame = requestAnimationFrame(() => {
      focusFrame = requestAnimationFrame(() =>
        newCompanyNameRef.current?.focus(),
      );
    });
    return () => {
      cancelAnimationFrame(modalRestoreFrame);
      if (focusFrame !== undefined) cancelAnimationFrame(focusFrame);
    };
  }, [companyKind]);

  useEffect(() => {
    if (
      state.status !== "error" ||
      state.field !== "jobDescription" ||
      handledJobDescriptionFailure.current === state
    ) {
      return;
    }
    handledJobDescriptionFailure.current = state;
    setJobDescriptionMode("pasted_text");
    setTouched((current) => new Set(current).add("jobDescription"));
    const frame = requestAnimationFrame(() =>
      pastedJobDescriptionRef.current?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [state]);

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
            setCompanyOptions([]);
            setCompanySearchStatus("unavailable");
          }
        } catch {
          if (!cancelled) {
            setCompanyOptions([]);
            setCompanySearchStatus("unavailable");
          }
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyQuery]);

  function allErrors(omitJobDescription = false): ClientErrors {
    const errors: ClientErrors = {};
    if (
      suppressionCsvSize !== null &&
      suppressionCsvSize > maximumSuppressionCsvBytes
    ) {
      errors.doNotContactCsv = t("suppressionCsv.errors.tooLarge");
    }
    if (companyKind === "existing" && selectedCompany === null) {
      errors.companyId = t("company.required");
    }
    if (companyKind === "new") {
      if (values.newCompanyName.trim() === "") {
        errors.newCompanyName = t("company.newName.required");
      } else if (!isValidRoleCompanyName(values.newCompanyName)) {
        errors.newCompanyName = t("company.newName.invalid");
      }
      if (!isValidOptionalRoleCompanyPrimaryDomain(values.newCompanyDomain)) {
        errors.newCompanyDomain = t("company.newDomain.invalid");
      }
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
      !omitJobDescription &&
      jobDescriptionMode === "pasted_text" &&
      values.pastedJobDescription.trim().length > maximumJobDescriptionLength
    ) {
      errors.jobDescription = t("jd.tooLong");
    }
    if (
      !omitJobDescription &&
      jobDescriptionMode === "url" &&
      !isValidOptionalRoleJobDescriptionUrl(values.jobDescriptionUrl)
    ) {
      errors.jobDescription = t("jd.invalidUrl");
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
  const hasGlobalFeedback =
    effectiveState.status === "error" &&
    effectiveState.field !== "jobDescription";

  function jobDescriptionFailureMessage(): string | null {
    if (
      effectiveState.status !== "error" ||
      effectiveState.field !== "jobDescription"
    ) {
      return null;
    }
    switch (effectiveState.code) {
      case "jd-invalid-url":
        return t("jd.fallback.invalid");
      case "jd-blocked-destination":
        return t("jd.fallback.blocked");
      case "jd-timeout":
        return t("jd.fallback.timeout");
      case "jd-too-large":
        return t("jd.fallback.tooLarge");
      case "jd-unsupported-mime":
        return t("jd.fallback.unsupported");
      case "jd-empty":
        return t("jd.fallback.empty");
      default:
        return t("jd.fallback.unavailable");
    }
  }

  function touch(field: RoleIntakeField) {
    setTouched((current) => new Set(current).add(field));
  }

  function dismissServerError(field: RoleIntakeField) {
    if (state.status === "error" && state.field === field) {
      if (
        state.code === "company-inactive" ||
        state.code === "company-not-found" ||
        state.code === "company-already-exists"
      ) {
        setIdempotencyKey(crypto.randomUUID());
      }
      setDismissedServerState(state);
    }
  }

  function updateValue(field: keyof DraftValues, value: string) {
    onDirty();
    dismissServerError(
      field === "jobDescriptionUrl" || field === "pastedJobDescription"
        ? "jobDescription"
        : field,
    );
    setValues((current) => ({ ...current, [field]: value }));
  }

  function errorFor(field: RoleIntakeField): string | undefined {
    if (serverField === field) {
      if (
        field === "newCompanyName" &&
        effectiveState.status === "error" &&
        effectiveState.code === "company-already-exists"
      ) {
        return t("company.newName.alreadyExists");
      }
      return errors[field] ?? t("feedback.invalidInput");
    }
    if (touched.has(field)) return errors[field];
    return undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const omitJobDescription =
      submitter instanceof HTMLButtonElement &&
      submitter.name === "jobDescriptionFallback" &&
      submitter.value === "omit";
    const nextErrors = allErrors(omitJobDescription);
    if (Object.keys(nextErrors).length === 0) return;
    event.preventDefault();
    setTouched(
      new Set<RoleIntakeField>([
        "companyId",
        "hiringManagerEmail",
        "hiringManagerName",
        "jobDescription",
        "newCompanyDomain",
        "newCompanyName",
        "roleTitle",
        "schedulingUrl",
        "weeklyApprovalTarget",
      ]),
    );
  }

  const companyError = errorFor("companyId");
  const newCompanyNameError = errorFor("newCompanyName");
  const newCompanyDomainError = errorFor("newCompanyDomain");
  const titleError = errorFor("roleTitle");
  const managerNameError = errorFor("hiringManagerName");
  const managerEmailError = errorFor("hiringManagerEmail");
  const jdError =
    serverField === "jobDescription" ? undefined : errorFor("jobDescription");
  const jdFailureMessage = jobDescriptionFailureMessage();
  const schedulingError = errorFor("schedulingUrl");
  const targetError = errorFor("weeklyApprovalTarget");
  const companyErrorId = `${fieldPrefix}-company-error`;
  const newCompanyNameErrorId = `${fieldPrefix}-new-company-name-error`;
  const newCompanyDomainDescriptionId = `${fieldPrefix}-new-company-domain-description`;
  const newCompanyDomainErrorId = `${fieldPrefix}-new-company-domain-error`;
  const trainingUseId = `${fieldPrefix}-new-company-training-use`;
  const trainingUseDescriptionId = `${fieldPrefix}-new-company-training-use-description`;
  const newCompanyDomainDescribedBy =
    newCompanyDomainError === undefined
      ? newCompanyDomainDescriptionId
      : [newCompanyDomainDescriptionId, newCompanyDomainErrorId].join(" ");
  const jobDescriptionDescriptionId = `${fieldPrefix}-jd-description`;
  const jobDescriptionErrorId = `${fieldPrefix}-jd-error`;
  const pastedJobDescriptionDescribedBy =
    jdError !== undefined || jdFailureMessage !== null
      ? [jobDescriptionDescriptionId, jobDescriptionErrorId].join(" ")
      : jobDescriptionDescriptionId;
  const jobDescriptionUrlDescribedBy =
    jdError === undefined
      ? jobDescriptionDescriptionId
      : [jobDescriptionDescriptionId, jobDescriptionErrorId].join(" ");

  return (
    <form
      action={action}
      aria-describedby={hasGlobalFeedback ? feedbackId : undefined}
      className="contents"
      noValidate
      onReset={(event) => event.preventDefault()}
      onSubmit={handleSubmit}
    >
      <input
        type="hidden"
        name="companyId"
        value={
          companyKind === "existing" ? (selectedCompany?.companyId ?? "") : ""
        }
        readOnly
      />
      <input type="hidden" name="companyKind" value={companyKind} readOnly />
      {companyKind === "existing" ? (
        <>
          <input type="hidden" name="newCompanyName" value="" readOnly />
          <input type="hidden" name="newCompanyDomain" value="" readOnly />
          <input type="hidden" name="newCompanyTrainingUse" value="" readOnly />
        </>
      ) : (
        <input
          type="hidden"
          name="newCompanyTrainingUse"
          value={trainingUseAllowed ? allowedTrainingUse : deniedTrainingUse}
          readOnly
        />
      )}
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
          {companyKind === "existing" ? (
            <FieldLabel htmlFor={`${fieldPrefix}-company`}>
              {t("company.label")}
            </FieldLabel>
          ) : (
            <FieldTitle>{t("company.label")}</FieldTitle>
          )}
          {companyKind === "existing" ? (
            <Combobox
              disabled={pending}
              filter={matchesCompanyPickerItem}
              isItemEqualToValue={(item, selected) =>
                item.kind === "new" || selected.kind === "new"
                  ? item.kind === selected.kind
                  : item.company.companyId === selected.company.companyId
              }
              itemToStringLabel={(item) =>
                item.kind === "new" ? t("company.add") : item.company.name
              }
              itemToStringValue={(item) =>
                item.kind === "new"
                  ? addNewCompanyValue
                  : item.company.companyId
              }
              items={companyPickerItems}
              value={selectedCompanyPickerItem}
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
                    setCompanyOptions([]);
                    setCompanySearchStatus("searching");
                  }
                } else if (
                  details.reason === "input-clear" ||
                  details.reason === "clear-press"
                ) {
                  dismissServerError("companyId");
                  setSelectedCompany(null);
                  setCompanyQuery("");
                  setCompanyOptions(companies);
                  setCompanySearchStatus("idle");
                }
              }}
              onValueChange={(item) => {
                if (item === null) {
                  setSelectedCompany(null);
                  return;
                }
                onDirty();
                dismissServerError("companyId");
                if (item.kind === "new") {
                  const requestedName = companyQuery.trim();
                  setCompanyKind("new");
                  setTrainingUseAllowed(false);
                  setSelectedCompany(null);
                  setValues((current) => ({
                    ...current,
                    newCompanyDomain: "",
                    newCompanyName: requestedName,
                  }));
                  setTouched((current) => {
                    const next = new Set(current);
                    next.delete("newCompanyDomain");
                    next.delete("newCompanyName");
                    return next;
                  });
                  return;
                }
                setSelectedCompany(item.company);
                setCompanyQuery("");
                setCompanySearchStatus("idle");
                touch("companyId");
              }}
            >
              <ComboboxInput
                ref={companyInputRef}
                id={`${fieldPrefix}-company`}
                aria-describedby={
                  companyError === undefined ? undefined : companyErrorId
                }
                aria-invalid={companyError !== undefined}
                aria-required="true"
                aria-busy={companySearchStatus === "searching"}
                className="w-full"
                clearLabel={t("company.clearLabel")}
                disabled={pending}
                maxLength={maximumNameLength}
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
                  {(item: CompanyPickerItem) => (
                    <ComboboxItem
                      key={
                        item.kind === "new"
                          ? addNewCompanyValue
                          : item.company.companyId
                      }
                      value={item}
                    >
                      {item.kind === "new" ? (
                        <>
                          <PlusIcon aria-hidden="true" />
                          <span>{t("company.add")}</span>
                        </>
                      ) : (
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{item.company.name}</span>
                          {item.company.primaryDomain === null ? null : (
                            <span className="truncate text-xs text-muted-foreground">
                              {item.company.primaryDomain}
                            </span>
                          )}
                        </span>
                      )}
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          ) : (
            <>
              <FieldDescription>{t("company.newDescription")}</FieldDescription>
              <Button
                disabled={pending}
                type="button"
                variant="outline"
                onClick={() => {
                  onDirty();
                  dismissServerError("newCompanyName");
                  setCompanyKind("existing");
                  setTrainingUseAllowed(false);
                  setCompanyQuery("");
                  setCompanyOptions(companies);
                  setCompanySearchStatus("idle");
                  requestAnimationFrame(() => companyInputRef.current?.focus());
                }}
              >
                {t("company.chooseExisting")}
              </Button>
            </>
          )}
          <FieldError id={companyErrorId}>{companyError}</FieldError>
        </Field>

        {companyKind === "new" ? (
          <>
            <Field data-invalid={newCompanyNameError !== undefined}>
              <FieldLabel htmlFor={`${fieldPrefix}-new-company-name`}>
                {t("company.newName.label")}
              </FieldLabel>
              <Input
                ref={newCompanyNameRef}
                id={`${fieldPrefix}-new-company-name`}
                aria-describedby={
                  newCompanyNameError === undefined
                    ? undefined
                    : newCompanyNameErrorId
                }
                aria-invalid={newCompanyNameError !== undefined}
                aria-required="true"
                autoComplete="organization"
                disabled={pending}
                maxLength={maximumNameLength + 1}
                name="newCompanyName"
                value={values.newCompanyName}
                onBlur={() => touch("newCompanyName")}
                onChange={(event) =>
                  updateValue("newCompanyName", event.target.value)
                }
              />
              <FieldError id={newCompanyNameErrorId}>
                {newCompanyNameError}
              </FieldError>
            </Field>

            <Field data-invalid={newCompanyDomainError !== undefined}>
              <FieldLabel htmlFor={`${fieldPrefix}-new-company-domain`}>
                {t("company.newDomain.label")}
              </FieldLabel>
              <Input
                id={`${fieldPrefix}-new-company-domain`}
                aria-describedby={newCompanyDomainDescribedBy}
                aria-invalid={newCompanyDomainError !== undefined}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                disabled={pending}
                inputMode="url"
                maxLength={maximumCompanyDomainLength + 1}
                name="newCompanyDomain"
                placeholder={t("company.newDomain.placeholder")}
                spellCheck={false}
                value={values.newCompanyDomain}
                onBlur={() => touch("newCompanyDomain")}
                onChange={(event) =>
                  updateValue("newCompanyDomain", event.target.value)
                }
              />
              <FieldDescription id={newCompanyDomainDescriptionId}>
                {t("company.newDomain.description")}
              </FieldDescription>
              <FieldError id={newCompanyDomainErrorId}>
                {newCompanyDomainError}
              </FieldError>
            </Field>

            <Field orientation="horizontal" className="sm:col-span-2">
              <Checkbox
                id={trainingUseId}
                aria-describedby={trainingUseDescriptionId}
                checked={trainingUseAllowed}
                disabled={pending}
                onCheckedChange={(checked) => {
                  onDirty();
                  setTrainingUseAllowed(checked === true);
                }}
              />
              <FieldContent>
                <FieldLabel htmlFor={trainingUseId}>
                  {t("company.trainingUse.label")}
                </FieldLabel>
                <FieldDescription id={trainingUseDescriptionId}>
                  {t("company.trainingUse.description")}
                </FieldDescription>
              </FieldContent>
            </Field>
          </>
        ) : null}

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

        <FieldSet className="gap-3 sm:col-span-2">
          <FieldLegend id={`${fieldPrefix}-jd-legend`} variant="label">
            {t("jd.label")}
          </FieldLegend>
          <ToggleGroup
            aria-labelledby={`${fieldPrefix}-jd-legend`}
            disabled={pending}
            spacing={0}
            value={[jobDescriptionMode]}
            variant="outline"
            onValueChange={(selection) => {
              const nextMode = selection[0];
              if (nextMode !== "pasted_text" && nextMode !== "url") return;
              onDirty();
              dismissServerError("jobDescription");
              setJobDescriptionMode(nextMode);
            }}
          >
            <ToggleGroupItem
              id={`${fieldPrefix}-jd-paste-mode`}
              value="pasted_text"
            >
              {t("jd.pasteMode")}
            </ToggleGroupItem>
            <ToggleGroupItem id={`${fieldPrefix}-jd-url-mode`} value="url">
              {t("jd.urlMode")}
            </ToggleGroupItem>
          </ToggleGroup>
          <input
            name="jobDescriptionMode"
            type="hidden"
            value={jobDescriptionMode}
            readOnly
          />
          <Field
            data-invalid={jdError !== undefined || jdFailureMessage !== null}
          >
            {jobDescriptionMode === "pasted_text" ? (
              <Textarea
                ref={pastedJobDescriptionRef}
                id={`${fieldPrefix}-job-description`}
                aria-describedby={pastedJobDescriptionDescribedBy}
                aria-invalid={
                  jdError !== undefined || jdFailureMessage !== null
                }
                aria-labelledby={`${fieldPrefix}-jd-legend ${fieldPrefix}-jd-paste-mode`}
                className="min-h-24"
                disabled={pending}
                maxLength={maximumJobDescriptionLength + 1}
                name="jobDescriptionValue"
                placeholder={t("jd.pastePlaceholder")}
                value={values.pastedJobDescription}
                onBlur={() => touch("jobDescription")}
                onChange={(event) =>
                  updateValue("pastedJobDescription", event.target.value)
                }
              />
            ) : (
              <Input
                id={`${fieldPrefix}-job-description-url`}
                aria-describedby={jobDescriptionUrlDescribedBy}
                aria-invalid={jdError !== undefined}
                aria-labelledby={`${fieldPrefix}-jd-legend ${fieldPrefix}-jd-url-mode`}
                autoComplete="url"
                disabled={pending}
                maxLength={maximumUrlLength + 1}
                name="jobDescriptionValue"
                placeholder={t("jd.urlPlaceholder")}
                type="url"
                value={values.jobDescriptionUrl}
                onBlur={() => touch("jobDescription")}
                onChange={(event) =>
                  updateValue("jobDescriptionUrl", event.target.value)
                }
              />
            )}
            <FieldDescription id={jobDescriptionDescriptionId}>
              {jobDescriptionMode === "pasted_text"
                ? t("jd.pasteDescription")
                : t("jd.urlDescription")}
            </FieldDescription>
            <FieldError id={jobDescriptionErrorId}>
              {jdFailureMessage === null ? (
                jdError
              ) : (
                <span className="flex flex-col items-start gap-2">
                  <span>{jdFailureMessage}</span>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => pastedJobDescriptionRef.current?.focus()}
                    >
                      {t("jd.fallback.pasteAction")}
                    </Button>
                    <Button
                      disabled={pending}
                      name="jobDescriptionFallback"
                      size="sm"
                      type="submit"
                      value="omit"
                      variant="outline"
                    >
                      {t("jd.fallback.omitAction")}
                    </Button>
                  </span>
                </span>
              )}
            </FieldError>
          </Field>
        </FieldSet>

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

        <Field
          className="sm:col-span-2"
          data-invalid={
            serverField === "doNotContactCsv" ||
            errors.doNotContactCsv !== undefined
          }
        >
          <FieldLabel htmlFor={`${fieldPrefix}-suppression-csv`}>
            {t("suppressionCsv.label")}
          </FieldLabel>
          <Input
            id={`${fieldPrefix}-suppression-csv`}
            accept=".csv,text/csv"
            name={suppressionCsvSize === null ? undefined : "doNotContactCsv"}
            aria-describedby={[
              `${fieldPrefix}-suppression-csv-description`,
              serverField === "doNotContactCsv" ? feedbackId : null,
              errors.doNotContactCsv
                ? `${fieldPrefix}-suppression-csv-error`
                : null,
            ]
              .filter(Boolean)
              .join(" ")}
            aria-invalid={
              serverField === "doNotContactCsv" ||
              errors.doNotContactCsv !== undefined
            }
            disabled={pending}
            onChange={(event) => {
              setSuppressionCsvSize(
                event.currentTarget.files?.[0]?.size ?? null,
              );
              onDirty();
              dismissServerError("doNotContactCsv");
            }}
            type="file"
          />
          <FieldDescription id={`${fieldPrefix}-suppression-csv-description`}>
            {t("suppressionCsv.description")}
          </FieldDescription>
          <FieldError id={`${fieldPrefix}-suppression-csv-error`}>
            {errors.doNotContactCsv}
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
