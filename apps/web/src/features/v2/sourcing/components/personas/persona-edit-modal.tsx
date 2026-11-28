"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { V2Modal } from "@/features/v2/kit/v2-modal";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2TextField } from "@/features/v2/kit/v2-text-field";

import type { SamplePersona } from "../../../sample-data/sourcing";
import { parseList, type PersonaFields } from "../../sourcing-state";
import {
  isFailTrigger,
  pendingClassName,
  useSimulatedSave,
} from "../use-simulated-save";

/**
 * Edits a persona's titles, locations and rationale. Saving creates a new
 * version. A rationale of "fail" makes the save fail, to show the error state.
 */
export function PersonaEditModal({
  onClose,
  onSave,
  open,
  persona,
}: Readonly<{
  onClose: () => void;
  onSave: (personaId: string, fields: PersonaFields) => void;
  open: boolean;
  persona: SamplePersona;
}>) {
  const t = useTranslations("V2.Sourcing.personas.modal");
  const formId = useId();
  const rationaleId = useId();
  const { save, status } = useSimulatedSave();
  const [titles, setTitles] = useState(persona.titles.join(", "));
  const [locations, setLocations] = useState(persona.locations.join(", "));
  const [rationale, setRationale] = useState(persona.rationale);
  const [needFields, setNeedFields] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const fields = {
      titles: parseList(titles),
      locations: parseList(locations),
      rationale: rationale.trim(),
    };
    if (fields.titles.length === 0 || fields.rationale === "") {
      setNeedFields(true);
      return;
    }
    setNeedFields(false);
    void save(isFailTrigger(fields.rationale), () => {
      onSave(persona.id, fields);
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
      title={t("title", { company: persona.company })}
      description={t("description")}
      closeLabel={t("close")}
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
          label={t("titles")}
          hint={t("titlesHint")}
          value={titles}
          onChange={(event) => setTitles(event.target.value)}
        />
        <V2TextField
          label={t("locations")}
          hint={t("locationsHint")}
          value={locations}
          onChange={(event) => setLocations(event.target.value)}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={rationaleId} className="font-semibold">
            {t("rationale")}
          </label>
          <textarea
            id={rationaleId}
            rows={4}
            value={rationale}
            onChange={(event) => setRationale(event.target.value)}
            className="w-full min-w-0 rounded-[0.625rem] border border-v2-input bg-v2-surface px-3 py-2.5 text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
          />
        </div>
        {needFields ? (
          <p role="alert" className="type-v2-small text-v2-error">
            {t("needFields")}
          </p>
        ) : null}
        {status === "error" ? (
          <p role="alert" className="type-v2-small text-v2-error">
            {t("error")}
          </p>
        ) : null}
      </form>
    </V2Modal>
  );
}
