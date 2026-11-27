"use client";

import { PencilIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { SamplePersona } from "../../../sample-data/sourcing";
import type { PersonaFields } from "../../sourcing-state";
import { ViewHeading } from "../view-state";
import { useModalSession } from "../use-modal-session";
import { PersonaEditModal } from "./persona-edit-modal";

function Field({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
      <dt className="text-v2-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The agent's search persona for each target company, editable by a Member. */
export function PersonasView({
  onSave,
  personas,
}: Readonly<{
  onSave: (personaId: string, fields: PersonaFields) => void;
  personas: readonly SamplePersona[];
}>) {
  const t = useTranslations("V2.Sourcing.personas");
  const format = useFormatter();
  const modal = useModalSession();
  const [editing, setEditing] = useState<SamplePersona | null>(null);

  function originText(persona: SamplePersona): string {
    if (persona.origin.kind === "member") {
      return t("origin.member", { name: persona.origin.name });
    }
    return persona.origin.roleBrainVersion === null
      ? t("origin.agent", { cycle: persona.origin.cycle })
      : t("origin.agentBrain", {
          cycle: persona.origin.cycle,
          version: persona.origin.roleBrainVersion,
        });
  }

  return (
    <div className="flex flex-col gap-5">
      <ViewHeading title={t("title")} description={t("description")} />
      {personas.length === 0 ? (
        <V2EmptyState title={t("empty")} />
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {personas.map((persona) => (
            <li key={persona.id} className="flex">
              <V2Card className="flex w-full flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="type-v2-section-title">{persona.company}</h3>
                  <V2Tag tone="neutral">
                    {t("version", { version: persona.version })}
                  </V2Tag>
                </div>
                <dl className="flex flex-col gap-2">
                  <Field label={t("fields.titles")}>
                    {format.list(persona.titles, {
                      type: "unit",
                      style: "long",
                    })}
                  </Field>
                  <Field label={t("fields.employment")}>
                    {t(`values.${persona.employment}`)}
                  </Field>
                  <Field label={t("fields.experience")}>
                    {t("values.experienceRange", {
                      min: persona.experience.minYears,
                      max: persona.experience.maxYears,
                    })}
                  </Field>
                  <Field label={t("fields.tenure")}>
                    {t("values.tenure", { months: persona.minTenureMonths })}
                  </Field>
                  <Field label={t("fields.locations")}>
                    {format.list(persona.locations, {
                      type: "unit",
                      style: "long",
                    })}
                  </Field>
                  <Field label={t("fields.education")}>
                    {t(`values.${persona.education}`)}
                  </Field>
                </dl>
                <p>{persona.rationale}</p>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                  <span className="type-v2-small text-v2-muted-foreground">
                    {originText(persona)}
                  </span>
                  <V2PillButton
                    variant="secondary"
                    size="compact"
                    aria-label={t("editLabel", { company: persona.company })}
                    onClick={() => {
                      setEditing(persona);
                      modal.show();
                    }}
                  >
                    <PencilIcon aria-hidden="true" />
                    {t("edit")}
                  </V2PillButton>
                </div>
              </V2Card>
            </li>
          ))}
        </ul>
      )}
      {editing === null ? null : (
        <PersonaEditModal
          key={modal.session}
          open={modal.open}
          persona={editing}
          onClose={modal.hide}
          onSave={onSave}
        />
      )}
    </div>
  );
}
