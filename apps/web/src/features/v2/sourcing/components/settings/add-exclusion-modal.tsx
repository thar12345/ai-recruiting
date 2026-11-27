"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { V2Modal } from "@/features/v2/kit/v2-modal";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2TextField } from "@/features/v2/kit/v2-text-field";

import {
  isFailTrigger,
  pendingClassName,
  useSimulatedSave,
} from "../use-simulated-save";

type Problem = "needCompany" | "duplicate";

/**
 * Adds a company this role never sources from. A duplicate is refused here,
 * and the name "fail" makes the save fail, to show the error state.
 */
export function AddExclusionModal({
  hasExclusion,
  onAdd,
  onClose,
  open,
}: Readonly<{
  hasExclusion: (company: string) => boolean;
  onAdd: (company: string, note: string) => void;
  onClose: () => void;
  open: boolean;
}>) {
  const t = useTranslations("V2.Sourcing.settings.exclusions.modal");
  const formId = useId();
  const { save, status } = useSimulatedSave();
  const [company, setCompany] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (company.trim() === "") {
      setProblem("needCompany");
      return;
    }
    if (hasExclusion(company)) {
      setProblem("duplicate");
      return;
    }
    setProblem(null);
    void save(isFailTrigger(company), () => {
      onAdd(company, note);
      onClose();
    });
  }

  const saving = status === "saving";

  return (
    <V2Modal
      open={open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description")}
      closeLabel={t("close")}
      size="narrow"
      footer={
        <>
          <V2PillButton variant="secondary" onClick={onClose}>
            {t("cancel")}
          </V2PillButton>
          <V2PillButton
            type="submit"
            form={formId}
            className={pendingClassName}
            disabled={saving}
            focusableWhenDisabled
          >
            {saving ? t("saving") : t("save")}
          </V2PillButton>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
        <V2TextField
          label={t("company")}
          value={company}
          error={problem === null ? undefined : t(problem)}
          onChange={(event) => {
            setCompany(event.target.value);
            setProblem(null);
          }}
        />
        <V2TextField
          label={t("note")}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {status === "error" ? (
          <p role="alert" className="type-v2-small text-v2-error">
            {t("error")}
          </p>
        ) : null}
      </form>
    </V2Modal>
  );
}
