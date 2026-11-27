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
 * Adds a company as a Member pick. A duplicate name is refused here, and the
 * name "fail" makes the save fail, to show the error state.
 */
export function AddTargetModal({
  hasCompany,
  onAdd,
  onClose,
  open,
}: Readonly<{
  hasCompany: (company: string) => boolean;
  onAdd: (company: string, reason: string) => void;
  onClose: () => void;
  open: boolean;
}>) {
  const t = useTranslations("V2.Sourcing.targets.modal");
  const formId = useId();
  const { save, status } = useSimulatedSave();
  const [company, setCompany] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (company.trim() === "") {
      setProblem("needCompany");
      return;
    }
    if (hasCompany(company)) {
      setProblem("duplicate");
      return;
    }
    setProblem(null);
    void save(isFailTrigger(company), () => {
      onAdd(company, reason);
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
          label={t("reason")}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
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
