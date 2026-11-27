"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";

import {
  roleBrainSeniorityLevels,
  roleBrainSeniorityYearsMaximum,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
} from "@provena/domain";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  emptySeniorityBandDraft,
  type SeniorityBandDraft,
  type SeniorityBandDraftState,
} from "@/features/roles/role-brain/seniority-band-draft";

/** The Role's band in the Seniority section, or why autonomous sourcing is blocked without one. */
export function SeniorityBandSummary({
  band,
}: Readonly<{ band: RoleBrainSeniorityBand | null }>) {
  const t = useTranslations("Product.Role.overview.brain.band");
  const headingId = useId();
  if (band === null) {
    return (
      <p className="text-muted-foreground" data-testid="seniority-band-missing">
        {t("missing")}
      </p>
    );
  }
  const level =
    band.levelMin === band.levelMax
      ? t(`levels.${band.levelMin}`)
      : t("levelRange", {
          max: t(`levels.${band.levelMax}`),
          min: t(`levels.${band.levelMin}`),
        });
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex flex-col gap-1 rounded-lg border p-3"
      data-testid="seniority-band"
    >
      <p className="type-label font-semibold" id={headingId}>
        {t("title")}
      </p>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">{t("level")}</dt>
        <dd>{level}</dd>
        <dt className="text-muted-foreground">{t("years")}</dt>
        <dd>
          {band.yearsMin === band.yearsMax
            ? t("yearsSingle", { count: band.yearsMax })
            : t("yearsRange", { max: band.yearsMax, min: band.yearsMin })}
        </dd>
      </dl>
    </div>
  );
}

function levelItems(
  label: (level: RoleBrainSeniorityLevel) => string,
): readonly Readonly<{ label: string; value: RoleBrainSeniorityLevel }>[] {
  return roleBrainSeniorityLevels.map((level) => ({
    label: label(level),
    value: level,
  }));
}

/** The four band fields in the Seniority edit dialog. The parent owns the draft and its state. */
export function SeniorityBandFields({
  draft,
  onChange,
  state,
}: Readonly<{
  draft: SeniorityBandDraft;
  onChange: (next: SeniorityBandDraft) => void;
  state: SeniorityBandDraftState;
}>) {
  const t = useTranslations("Product.Role.overview.brain.band");
  const idPrefix = useId();
  const errorId = `${idPrefix}-error`;
  const helpId = `${idPrefix}-help`;
  const problem = state.status === "invalid" ? state.problem : null;
  const items = levelItems((level) => t(`levels.${level}`));
  const levelInvalid = problem === "levels_inverted";
  const yearsInvalid =
    problem === "years_invalid" || problem === "years_inverted";
  const describedBy = problem === null ? helpId : `${helpId} ${errorId}`;

  function levelField(field: "levelMax" | "levelMin", label: string) {
    const id = `${idPrefix}-${field}`;
    return (
      <Field data-invalid={levelInvalid || undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Select
          items={items}
          value={draft[field] === "" ? null : draft[field]}
          onValueChange={(value) =>
            onChange({ ...draft, [field]: value ?? "" })
          }
        >
          <SelectTrigger
            id={id}
            className="w-full"
            aria-describedby={describedBy}
            aria-invalid={levelInvalid || undefined}
          >
            <SelectValue placeholder={t("edit.levelPlaceholder")} />
          </SelectTrigger>
          <SelectContent align="start">
            <SelectGroup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    );
  }

  function yearsField(field: "yearsMax" | "yearsMin", label: string) {
    const id = `${idPrefix}-${field}`;
    return (
      <Field data-invalid={yearsInvalid || undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          aria-describedby={describedBy}
          aria-invalid={yearsInvalid || undefined}
          value={draft[field]}
          onChange={(event) =>
            onChange({ ...draft, [field]: event.target.value })
          }
        />
      </Field>
    );
  }

  return (
    <FieldSet className="rounded-lg border p-3">
      <FieldLegend variant="label">{t("edit.legend")}</FieldLegend>
      <FieldDescription id={helpId}>
        {t("edit.help", { max: roleBrainSeniorityYearsMaximum })}
      </FieldDescription>
      <div className="grid gap-3 sm:grid-cols-2">
        {levelField("levelMin", t("edit.levelMin"))}
        {levelField("levelMax", t("edit.levelMax"))}
        {yearsField("yearsMin", t("edit.yearsMin"))}
        {yearsField("yearsMax", t("edit.yearsMax"))}
      </div>
      {problem === null ? null : (
        <FieldError id={errorId}>
          {t(`edit.problems.${problem}`, {
            max: roleBrainSeniorityYearsMaximum,
          })}
        </FieldError>
      )}
      {state.status === "empty" ? null : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => onChange(emptySeniorityBandDraft)}
        >
          {t("edit.clear")}
        </Button>
      )}
    </FieldSet>
  );
}
