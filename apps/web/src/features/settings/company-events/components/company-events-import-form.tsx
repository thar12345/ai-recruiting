"use client";

import { useActionState, useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  LoaderCircleIcon,
  UploadIcon,
} from "lucide-react";

import {
  companyEventSources,
  type CompanyEventSource,
} from "@provena/contracts/browser";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { importCompanyEventsAction } from "@/features/settings/company-events/company-events-actions";
import {
  initialCompanyEventsImportState,
  type CompanyEventsImportState,
} from "@/features/settings/company-events/company-events-action-state";

function ImportFeedback({
  id,
  state,
}: Readonly<{ id: string; state: CompanyEventsImportState }>) {
  const t = useTranslations("Product.Settings.companyEvents.feedback");
  if (state.status === "idle") return null;
  if (state.status === "success")
    return (
      <Alert id={id} variant="success" role="status" aria-live="polite">
        <CheckCircle2Icon />
        <AlertDescription>
          {t("imported", {
            duplicates: state.duplicateCount,
            inserted: state.insertedCount,
          })}
        </AlertDescription>
      </Alert>
    );
  if (state.code === "invalid_rows")
    return (
      <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
        <CircleAlertIcon />
        <AlertTitle>{t("rowsTitle")}</AlertTitle>
        <AlertDescription>
          <ul className="flex flex-col gap-1">
            {state.rows.map((row) => (
              <li key={row.rowNumber}>
                {row.issue === null
                  ? t("rowRefused", { row: row.rowNumber })
                  : t("row", {
                      issue: t(`rowIssues.${row.issue}`),
                      row: row.rowNumber,
                    })}
              </li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>
    );
  let message: string;
  switch (state.code) {
    case "file_missing":
      message = t("fileMissing");
      break;
    case "file_too_large":
      message = t("fileTooLarge");
      break;
    case "invalid_source":
      message = t("invalidSource");
      break;
    case "invalid_utf8":
      message = t("invalidUtf8");
      break;
    case "invalid_file":
      message = t("invalidFile", { issue: t(`issues.${state.issue}`) });
      break;
    case "unavailable":
      message = t("unavailable");
      break;
  }
  return (
    <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
      <CircleAlertIcon />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function CompanyEventsImportForm() {
  const t = useTranslations("Product.Settings.companyEvents.import");
  const [state, formAction, pending] = useActionState(
    importCompanyEventsAction,
    initialCompanyEventsImportState,
  );
  const [source, setSource] = useState<CompanyEventSource>("layoffs_fyi");
  const sourceId = useId();
  const fileId = useId();
  const hintId = useId();
  const feedbackId = useId();

  return (
    <form
      action={formAction}
      className="flex min-w-0 flex-col gap-4"
      // React resets a form after its action settles; that would silently
      // switch a rejected WARN or Member CSV retry back to the default source.
      onReset={(event) => event.preventDefault()}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={sourceId}>{t("sourceLabel")}</FieldLabel>
          <select
            className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
            id={sourceId}
            name="source"
            onChange={(event) =>
              setSource(event.target.value as CompanyEventSource)
            }
            value={source}
          >
            {companyEventSources.map((value) => (
              <option key={value} value={value}>
                {t(`sources.${value}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={fileId}>{t("fileLabel")}</FieldLabel>
          <Input
            accept=".csv,text/csv"
            aria-describedby={
              state.status === "idle" ? hintId : `${hintId} ${feedbackId}`
            }
            id={fileId}
            name="eventsFile"
            required
            type="file"
          />
          <FieldDescription id={hintId}>{t("description")}</FieldDescription>
        </Field>
      </FieldGroup>
      <ImportFeedback id={feedbackId} state={state} />
      <Button className="self-start" disabled={pending} type="submit">
        {pending ? (
          <LoaderCircleIcon
            data-icon="inline-start"
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <UploadIcon data-icon="inline-start" />
        )}
        {pending ? t("pending") : t("submit")}
      </Button>
    </form>
  );
}
