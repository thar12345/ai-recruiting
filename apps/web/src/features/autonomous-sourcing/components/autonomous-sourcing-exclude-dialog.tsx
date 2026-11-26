"use client";

import { useId, useState, type FormEvent, type RefObject } from "react";

import { BanIcon } from "lucide-react";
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
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";

import { useAutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";

/** The most a reason can hold; the database refuses more. */
const maximumNoteLength = 500;

/**
 * Asks for an optional reason and excludes one listed company from the Role. It is
 * opened from the row menu, closes when the Member confirms or cancels, and hands
 * focus back to the row's menu button. What the exclusion did is said once, in the
 * Companies page's status region.
 */
export function AutonomousSourcingExcludeDialog({
  company,
  finalFocus,
  onClose,
}: Readonly<{
  company: AutonomousSourcingListedCompanyView;
  /** The control that opened the menu this dialog came from. */
  finalFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}>) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { excludeListed } = useAutonomousSourcingCompanyEdits();
  const noteId = useId();
  const [note, setNote] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    excludeListed(company, note);
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("exclusions.dialog.close")}
        finalFocus={finalFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {t("exclusions.dialog.title", { company: company.name })}
          </DialogTitle>
          <DialogDescription>
            {t("exclusions.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={noteId}>
                {t("exclusions.dialog.reason")}
              </FieldLabel>
              <Textarea
                id={noteId}
                maxLength={maximumNoteLength}
                name="note"
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                value={note}
              />
              <FieldDescription>
                {t("exclusions.dialog.reasonHint")}
              </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {common("cancel")}
            </DialogClose>
            <Button type="submit">
              <BanIcon data-icon="inline-start" aria-hidden="true" />
              {t("exclusions.dialog.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
