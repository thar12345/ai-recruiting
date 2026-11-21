"use client";

import { useId, useRef, useState, type FormEvent } from "react";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";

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
import {
  idleAutonomousSourcingAddCompanyActionState,
  type AutonomousSourcingAddCompanyActionState,
  type AutonomousSourcingAddCompanyErrorCode,
} from "@/features/autonomous-sourcing/autonomous-sourcing-company-action-state";
import { addAutonomousSourcingCompanyAction } from "@/features/autonomous-sourcing/autonomous-sourcing-company-actions";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { addedCompanyOutcomeOf } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-view-model";
import { cn } from "@/lib/utils";

/** The most a name can hold; the database refuses more. */
const maximumNameLength = 300;

type Tracked = Readonly<{ targetCompanyId: string; typedName: string }>;

/**
 * Adds a company to the Role by name and an optional website, and follows what
 * Exa made of it. The check is background work, so the dialog stays open after
 * the Member adds the company and reads the company's row from the list the page
 * refreshes while it is pending: checking, confirmed, not found, or uncertain when
 * the check was interrupted. One status region says each in a sentence, so no
 * meaning rests on colour, and refusals are said there too. Each add keeps one
 * idempotency key for as long as its answer is unknown, so pressing the button
 * again after a failure repeats the request instead of making a new company.
 */
export function AutonomousSourcingAddCompanyDialog({
  companies,
  roleId,
}: Readonly<{
  companies: readonly AutonomousSourcingListedCompanyView[];
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.add");
  const common = useTranslations("Product.Common");
  const fieldId = useId();
  const statusId = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const [error, setError] =
    useState<AutonomousSourcingAddCompanyErrorCode | null>(null);
  const keys = useRef(new Map<string, string>());

  const company =
    tracked === null
      ? undefined
      : companies.find(
          (candidate) => candidate.targetCompanyId === tracked.targetCompanyId,
        );
  const outcome = tracked === null ? null : addedCompanyOutcomeOf(company);

  function reset() {
    setName("");
    setWebsite("");
    setTracked(null);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const intentId = `${name}|${website}`;
    const key = keys.current.get(intentId) ?? crypto.randomUUID();
    keys.current.set(intentId, key);
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("name", name);
    formData.set("website", website);
    formData.set("idempotencyKey", key);
    setPending(true);
    let state: AutonomousSourcingAddCompanyActionState;
    try {
      state = await addAutonomousSourcingCompanyAction(
        idleAutonomousSourcingAddCompanyActionState,
        formData,
      );
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    // The answer and the end of the request commit together, so the dialog can
    // be closed the moment it shows the answer.
    setPending(false);
    if (state.status === "idle") return;
    if (state.status === "success" || state.code !== "unavailable") {
      keys.current.delete(intentId);
    }
    if (state.status === "error") {
      setError(state.code);
      return;
    }
    setError(null);
    setTracked({
      targetCompanyId: state.targetCompanyId,
      typedName: name.trim(),
    });
  }

  const fieldError =
    error === "name_invalid" || error === "name_refused"
      ? "name"
      : error === "website_invalid"
        ? "website"
        : null;
  const websiteHintId = `${fieldId}-website-hint`;
  const websiteDescribedBy = [
    websiteHintId,
    fieldError === "website" ? statusId : "",
  ]
    .join(" ")
    .trim();
  const shown = company?.name ?? tracked?.typedName ?? "";
  const confirmedDomain = company?.domain ?? null;
  const sentence =
    error !== null
      ? t(`errors.${error}`)
      : outcome === null
        ? null
        : outcome === "confirmed"
          ? confirmedDomain === null
            ? t("status.confirmedNoWebsite", { company: shown })
            : t("status.confirmed", { company: shown, domain: confirmedDomain })
          : t(`status.${outcome}`, { company: shown });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger render={<Button type="button" variant="outline" />}>
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        {t("trigger")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {tracked === null ? (
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={handleSubmit}
          >
            <FieldGroup>
              <Field data-invalid={fieldError === "name"}>
                <FieldLabel htmlFor={`${fieldId}-name`}>{t("name")}</FieldLabel>
                <Input
                  aria-describedby={
                    fieldError === "name" ? statusId : undefined
                  }
                  aria-invalid={fieldError === "name"}
                  autoComplete="off"
                  id={`${fieldId}-name`}
                  maxLength={maximumNameLength}
                  name="name"
                  onChange={(event) => setName(event.target.value)}
                  required
                  value={name}
                />
              </Field>
              <Field data-invalid={fieldError === "website"}>
                <FieldLabel htmlFor={`${fieldId}-website`}>
                  {t("website")}
                </FieldLabel>
                <Input
                  aria-describedby={websiteDescribedBy}
                  aria-invalid={fieldError === "website"}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  id={`${fieldId}-website`}
                  inputMode="url"
                  name="website"
                  onChange={(event) => setWebsite(event.target.value)}
                  placeholder={t("websitePlaceholder")}
                  value={website}
                />
                <FieldDescription id={websiteHintId}>
                  {t("websiteHint")}
                </FieldDescription>
              </Field>
            </FieldGroup>
            <div role="status">
              {sentence === null ? null : (
                <p className="type-body text-destructive" id={statusId}>
                  {sentence}
                </p>
              )}
            </div>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                {common("cancel")}
              </DialogClose>
              <Button disabled={pending} type="submit">
                <PlusIcon data-icon="inline-start" aria-hidden="true" />
                {t("submit")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <div role="status">
              {sentence === null ? null : (
                <p
                  className={cn("type-body", {
                    "text-muted-foreground":
                      outcome === "pending" || outcome === "confirmed",
                  })}
                  id={statusId}
                >
                  {sentence}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button onClick={reset} type="button" variant="outline">
                {t("another")}
              </Button>
              <DialogClose render={<Button type="button" />}>
                {t("done")}
              </DialogClose>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
