"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { V2Modal } from "@/features/v2/kit/v2-modal";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2SearchField } from "@/features/v2/kit/v2-search-field";
import { V2Segmented } from "@/features/v2/kit/v2-segmented";
import { V2TextField } from "@/features/v2/kit/v2-text-field";
import type {
  DraftRole,
  NewRoleFailure,
} from "@/features/v2/sample-data/roles";
import { sampleCompanies } from "@/features/v2/sample-data/shared";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";
import { cn } from "@/lib/utils";

import {
  deriveCreatedDraft,
  emptyNewRoleForm,
  firstInvalidField,
  isNewRoleFormDirty,
  newRoleCompanyChoice,
  resolveNewRoleSubmission,
  validateNewRoleForm,
  type NewRoleField,
  type NewRoleFormValues,
} from "../new-role-form";

const fieldClassName =
  "w-full min-w-0 rounded-[0.625rem] border border-v2-input bg-v2-surface px-3 text-v2-foreground placeholder:text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

function Chip({
  children,
  dashed = false,
  onClick,
  pressed,
}: Readonly<{
  children: ReactNode;
  dashed?: boolean;
  onClick: () => void;
  pressed: boolean;
}>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 type-v2-body font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
        dashed && !pressed && "border-dashed",
        pressed
          ? "border-transparent bg-v2-accent text-v2-accent-foreground"
          : "border-v2-input bg-v2-surface text-v2-foreground hover:bg-v2-subtle",
      )}
    >
      {children}
    </button>
  );
}

function FieldError({
  children,
  id,
}: Readonly<{ children: string; id: string }>) {
  return (
    <p id={id} role="alert" className="type-v2-small text-v2-error">
      {children}
    </p>
  );
}

export function NewRoleModal({
  nextDraftId,
  onClose,
  onCreated,
  open,
}: Readonly<{
  nextDraftId: string;
  onClose: () => void;
  onCreated: (draft: DraftRole) => void;
  open: boolean;
}>) {
  const t = useTranslations("Product.Roles.create");
  const common = useTranslations("Product.Common");
  const [values, setValues] = useState<NewRoleFormValues>(emptyNewRoleForm);
  const [companySearch, setCompanySearch] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [collidedName, setCollidedName] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<
    NewRoleFailure | "companyAlreadyExists" | null
  >(null);
  const [pending, setPending] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  const formId = useId();
  const companyLabelId = useId();
  const jdLabelId = useId();
  const jdDescriptionId = useId();
  const csvDescriptionId = useId();
  const trainingUseId = useId();
  const companyErrorId = `${formId}-company-error`;
  const bannerRef = useRef<HTMLParagraphElement>(null);

  const errors = {
    ...(attempted ? validateNewRoleForm(values) : {}),
    ...(collidedName !== null &&
    values.companyId === newRoleCompanyChoice &&
    values.newCompanyName.trim().toLowerCase() === collidedName
      ? { newName: "alreadyExists" as const }
      : {}),
  };

  useEffect(() => {
    if (feedback !== null) bannerRef.current?.focus();
  }, [feedback]);

  function update(patch: Partial<NewRoleFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
  }

  function fieldId(field: NewRoleField) {
    return `${formId}-${field}`;
  }

  function reset() {
    setValues(emptyNewRoleForm);
    setCompanySearch("");
    setAttempted(false);
    setCollidedName(null);
    setFeedback(null);
    setPending(false);
    setDiscardOpen(false);
  }

  function closeAndReset() {
    reset();
    onClose();
  }

  function requestClose() {
    if (pending) return;
    if (isNewRoleFormDirty(values)) {
      setDiscardOpen(true);
      return;
    }
    closeAndReset();
  }

  async function submit() {
    if (pending) return;
    setFeedback(null);
    setAttempted(true);

    const invalid = firstInvalidField(validateNewRoleForm(values));
    if (invalid !== null) {
      document.getElementById(fieldId(invalid))?.focus();
      return;
    }

    const resolution = resolveNewRoleSubmission(values);
    setPending(true);
    try {
      await simulateSampleRequest(resolution, {
        fail: resolution.kind === "failure",
      });
    } catch {
      setPending(false);
      if (resolution.kind === "failure") {
        setFeedback(resolution.feedback);
        setCollidedName(resolution.collidedName ?? null);
      }
      return;
    }

    onCreated(deriveCreatedDraft(values, nextDraftId));
    reset();
  }

  const companyQuery = companySearch.trim().toLowerCase();
  const visibleCompanies = sampleCompanies.filter((company) =>
    company.name.toLowerCase().includes(companyQuery),
  );

  return (
    <>
      <V2Modal
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={t("title")}
        description={t("description")}
        closeLabel={common("close")}
        footer={
          <>
            <V2PillButton
              variant="secondary"
              disabled={pending}
              onClick={requestClose}
            >
              {common("cancel")}
            </V2PillButton>
            <V2PillButton
              type="submit"
              form={formId}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? t("submitting") : t("submit")}
            </V2PillButton>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset
            disabled={pending}
            className="m-0 flex min-w-0 flex-col gap-4.5 border-0 p-0"
          >
            {feedback === null ? null : (
              <p
                ref={bannerRef}
                tabIndex={-1}
                role="alert"
                className="rounded-[0.625rem] border border-v2-error px-3.5 py-3 text-v2-error"
              >
                {t(`feedback.${feedback}`)}
              </p>
            )}

            <div
              role="group"
              aria-labelledby={companyLabelId}
              className="flex flex-col gap-2"
            >
              <span id={companyLabelId} className="font-semibold">
                {t("company.label")}
              </span>
              <V2SearchField
                label={t("company.placeholder")}
                placeholder={t("company.placeholder")}
                value={companySearch}
                onChange={(event) => setCompanySearch(event.target.value)}
                aria-describedby={
                  errors.company === undefined ? undefined : companyErrorId
                }
                aria-invalid={errors.company === undefined ? undefined : true}
                id={fieldId("company")}
                className="rounded-[0.625rem]"
              />
              <div className="flex flex-wrap gap-2">
                {visibleCompanies.map((company) => (
                  <Chip
                    key={company.id}
                    pressed={values.companyId === company.id}
                    onClick={() => update({ companyId: company.id })}
                  >
                    {company.name}
                  </Chip>
                ))}
                <Chip
                  dashed
                  pressed={values.companyId === newRoleCompanyChoice}
                  onClick={() => update({ companyId: newRoleCompanyChoice })}
                >
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                  {t("company.add")}
                </Chip>
              </div>
              {visibleCompanies.length === 0 ? (
                <p className="text-v2-muted-foreground">{t("company.empty")}</p>
              ) : null}
              {errors.company === undefined ? null : (
                <FieldError id={companyErrorId}>
                  {t("company.required")}
                </FieldError>
              )}
              {values.companyId === newRoleCompanyChoice ? (
                <div className="flex flex-col gap-3 rounded-xl bg-v2-subtle p-3.5">
                  <p className="type-v2-small text-v2-muted-foreground">
                    {t("company.newDescription")}
                  </p>
                  <V2TextField
                    label={t("company.newName.label")}
                    value={values.newCompanyName}
                    onChange={(event) =>
                      update({ newCompanyName: event.target.value })
                    }
                    error={
                      errors.newName === undefined
                        ? undefined
                        : errors.newName === "alreadyExists"
                          ? t("company.newName.alreadyExists")
                          : t("company.newName.required")
                    }
                    id={fieldId("newName")}
                  />
                  <V2TextField
                    label={t("company.newDomain.label")}
                    placeholder={t("company.newDomain.placeholder")}
                    hint={t("company.newDomain.description")}
                    value={values.newCompanyDomain}
                    onChange={(event) =>
                      update({ newCompanyDomain: event.target.value })
                    }
                    error={
                      errors.newDomain === undefined
                        ? undefined
                        : t("company.newDomain.invalid")
                    }
                    id={fieldId("newDomain")}
                  />
                  <label
                    htmlFor={trainingUseId}
                    className="flex cursor-pointer items-start gap-2.5"
                  >
                    <input
                      id={trainingUseId}
                      type="checkbox"
                      aria-labelledby={`${trainingUseId}-label`}
                      aria-describedby={`${trainingUseId}-description`}
                      checked={values.trainingUse}
                      onChange={(event) =>
                        update({ trainingUse: event.target.checked })
                      }
                      className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span
                        id={`${trainingUseId}-label`}
                        className="font-semibold"
                      >
                        {t("company.trainingUse.label")}
                      </span>
                      <span
                        id={`${trainingUseId}-description`}
                        className="type-v2-small text-v2-muted-foreground"
                      >
                        {t("company.trainingUse.description")}
                      </span>
                    </span>
                  </label>
                </div>
              ) : null}
            </div>

            <V2TextField
              label={t("roleTitle.label")}
              placeholder={t("roleTitle.placeholder")}
              value={values.roleTitle}
              onChange={(event) => update({ roleTitle: event.target.value })}
              error={
                errors.roleTitle === undefined
                  ? undefined
                  : t("roleTitle.required")
              }
              id={fieldId("roleTitle")}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <V2TextField
                label={t("managerName.label")}
                value={values.managerName}
                onChange={(event) =>
                  update({ managerName: event.target.value })
                }
              />
              <V2TextField
                label={t("managerEmail.label")}
                type="email"
                value={values.managerEmail}
                onChange={(event) =>
                  update({ managerEmail: event.target.value })
                }
                error={
                  errors.managerEmail === undefined
                    ? undefined
                    : t("managerEmail.invalid")
                }
                id={fieldId("managerEmail")}
              />
            </div>

            <div className="flex flex-col gap-2">
              <span id={jdLabelId} className="font-semibold">
                {t("jd.label")}
              </span>
              <V2Segmented
                label={t("jd.label")}
                className="self-start"
                value={values.jdMode}
                onValueChange={(jdMode) => update({ jdMode })}
                options={[
                  { value: "paste", label: t("jd.pasteMode") },
                  { value: "url", label: t("jd.urlMode") },
                ]}
              />
              {values.jdMode === "paste" ? (
                <>
                  <textarea
                    aria-labelledby={jdLabelId}
                    aria-describedby={jdDescriptionId}
                    rows={5}
                    placeholder={t("jd.pastePlaceholder")}
                    value={values.jdText}
                    onChange={(event) => update({ jdText: event.target.value })}
                    className={cn(fieldClassName, "resize-y py-2.5")}
                  />
                  <span
                    id={jdDescriptionId}
                    className="type-v2-small text-v2-muted-foreground"
                  >
                    {t("jd.pasteDescription")}
                  </span>
                </>
              ) : (
                <>
                  <input
                    type="url"
                    aria-labelledby={jdLabelId}
                    aria-describedby={jdDescriptionId}
                    placeholder={t("jd.urlPlaceholder")}
                    value={values.jdUrl}
                    onChange={(event) => update({ jdUrl: event.target.value })}
                    className={cn(fieldClassName, "min-h-11")}
                  />
                  <span
                    id={jdDescriptionId}
                    className="type-v2-small text-v2-muted-foreground"
                  >
                    {t("jd.urlDescription")}
                  </span>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <V2TextField
                label={t("scheduling.label")}
                type="url"
                placeholder={t("scheduling.placeholder")}
                hint={t("scheduling.description")}
                value={values.schedulingLink}
                onChange={(event) =>
                  update({ schedulingLink: event.target.value })
                }
              />
              <V2TextField
                label={t("target.label")}
                type="number"
                inputMode="numeric"
                min={1}
                max={50}
                hint={t("target.description")}
                value={values.weeklyTarget}
                onChange={(event) =>
                  update({ weeklyTarget: event.target.value })
                }
                error={
                  errors.target === undefined ? undefined : t("target.invalid")
                }
                id={fieldId("target")}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${formId}-csv`} className="font-semibold">
                {t("suppressionCsv.label")}
              </label>
              <input
                id={`${formId}-csv`}
                type="file"
                accept=".csv,text/csv"
                aria-describedby={csvDescriptionId}
                onChange={(event) =>
                  update({
                    csvFileName: event.target.files?.[0]?.name ?? null,
                  })
                }
                className="min-h-11 w-full min-w-0 cursor-pointer rounded-[0.625rem] border border-dashed border-v2-input bg-v2-table-header px-3 py-2.5 text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
              />
              <span
                id={csvDescriptionId}
                className="type-v2-small text-v2-muted-foreground"
              >
                {t("suppressionCsv.description")}
              </span>
            </div>
          </fieldset>
        </form>
      </V2Modal>

      <V2Modal
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        size="narrow"
        title={t("discard.title")}
        description={t("discard.description")}
        closeLabel={common("close")}
        footer={
          <>
            <V2PillButton
              variant="secondary"
              onClick={() => setDiscardOpen(false)}
            >
              {t("discard.keepEditing")}
            </V2PillButton>
            <V2PillButton onClick={closeAndReset}>
              {t("discard.confirm")}
            </V2PillButton>
          </>
        }
      >
        {null}
      </V2Modal>
    </>
  );
}
