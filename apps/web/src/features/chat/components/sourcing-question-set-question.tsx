"use client";

import { useId } from "react";
import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  companyBrainSections,
  roleBrainSections,
  type CompanyBrainSection,
  type RoleBrainSection,
} from "@provena/domain";

import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  pickKey,
  type QuestionState,
} from "@/features/chat/sourcing-question-card-answers";
import type {
  SourcingQuestionCardQuestionModel,
  SourcingQuestionRecommendedFromModel,
} from "@/features/chat/tool-result-view-model";
import { cn } from "@/lib/utils";

/** What Skip or Not sure does to the options of a question: they stay pressable and readable, in the muted text colour. */
const mutedOption = "text-muted-foreground";

const roleBrainKeys = {
  anti_pattern: "antiPattern",
  location_rule: "locationRule",
  must_have: "mustHave",
  nice_to_have: "niceToHave",
  salary_band: "salaryBand",
  selling_point: "sellingPoint",
  seniority: "seniority",
  target_background: "targetBackground",
  target_company: "targetCompany",
} as const satisfies Record<RoleBrainSection, string>;

const companyBrainKeys = {
  competitor: "competitor",
  customers_and_business_model: "customersAndBusinessModel",
  founders_and_team: "foundersAndTeam",
  growth_and_momentum: "growthAndMomentum",
  selling_point: "sellingPoint",
  stage_and_funding: "stageAndFunding",
  talent_source: "talentSource",
  technology_and_engineering: "technologyAndEngineering",
  what_they_do: "whatTheyDo",
} as const satisfies Record<CompanyBrainSection, string>;

/** The catalog key under `question.card.recommendedFrom` that says where a recommendation came from. */
function recommendedFromKey(
  from: SourcingQuestionRecommendedFromModel,
):
  | `companyBrain.${(typeof companyBrainKeys)[CompanyBrainSection]}`
  | `roleBrain.${(typeof roleBrainKeys)[RoleBrainSection]}`
  | "agent"
  | "jobDescription" {
  if (from.source === "role_brain") {
    const section = roleBrainSections.find((entry) => entry === from.section);
    if (section !== undefined) return `roleBrain.${roleBrainKeys[section]}`;
  }
  if (from.source === "company_brain") {
    const section = companyBrainSections.find(
      (entry) => entry === from.section,
    );
    if (section !== undefined)
      return `companyBrain.${companyBrainKeys[section]}`;
  }
  return from.source === "job_description" ? "jobDescription" : "agent";
}

/**
 * One question of a card: its numbered text, where the recommendation came
 * from, the options with the recommended ones already pressed and labelled
 * "Recommended", and Skip and Not sure. Pressing Skip or Not sure clears the
 * picks and mutes the options; picking an option clears the flag. A choice
 * question always keeps one option pressed until Skip or Not sure is.
 */
export function SourcingQuestionSetQuestion({
  disabled,
  index,
  onChange,
  question,
  required,
  state,
}: Readonly<{
  disabled: boolean;
  index: number;
  onChange: (next: QuestionState) => void;
  question: SourcingQuestionCardQuestionModel;
  required: boolean;
  state: QuestionState;
}>) {
  const t = useTranslations("Product.Chat.sourcingBrief");
  const labelId = useId();
  const multiple = question.kind === "companies";
  const flagged = state.flag !== null;

  // A single-choice question keeps its pick when the pressed option is clicked
  // again: an empty pick saves as a skip, and the recommended answer starts
  // pressed, so clicking the option a Member wants would otherwise skip it.
  const chooseOptions = (next: readonly string[]) => {
    if (!multiple && next.length === 0) return;
    onChange({ extras: state.extras, flag: null, picks: next });
  };

  const chooseFlag = (next: readonly string[]) => {
    const [value] = next;
    onChange({
      extras: state.extras,
      flag: value === "skip" || value === "unknown" ? value : null,
      picks: [],
    });
  };

  return (
    <Field aria-labelledby={labelId} className="min-w-0 gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p
          className="flex flex-wrap items-center gap-2 type-reading font-semibold break-words"
          id={labelId}
        >
          {t("question.card.numbered", {
            number: index + 1,
            question: question.text,
          })}
          {required ? (
            <Badge size="lg" variant="secondary">
              {t("question.required")}
            </Badge>
          ) : null}
        </p>
        <p className="type-body text-muted-foreground">
          {t(
            `question.card.recommendedFrom.${recommendedFromKey(question.recommendedFrom)}`,
          )}
        </p>
      </div>

      <ToggleGroup
        aria-label={t("question.card.optionsLabel", {
          question: question.text,
        })}
        className="max-w-full flex-wrap"
        disabled={disabled}
        multiple={multiple}
        onValueChange={(next) => chooseOptions(next.map(String))}
        value={[...state.picks]}
        variant="outline"
      >
        {question.options.map((option, optionIndex) => {
          const key = pickKey(question, optionIndex);
          const pressed = state.picks.includes(key);
          return (
            <ToggleGroupItem
              className={cn(
                "h-auto min-h-10 max-w-full gap-2 whitespace-normal lg:min-h-8",
                flagged ? mutedOption : undefined,
              )}
              key={key}
              value={key}
            >
              {pressed ? (
                <CheckIcon aria-hidden="true" data-icon="inline-start" />
              ) : null}
              {option.label}
              {option.recommended ? (
                <Badge size="lg" className="uppercase" variant="outline">
                  {t("question.card.recommended")}
                </Badge>
              ) : null}
            </ToggleGroupItem>
          );
        })}
        {state.extras.map((extra) => (
          <ToggleGroupItem
            className={cn(
              "h-auto min-h-10 max-w-full gap-2 whitespace-normal lg:min-h-8",
              flagged ? mutedOption : undefined,
            )}
            key={extra.providerCompanyId}
            value={extra.providerCompanyId}
          >
            {state.picks.includes(extra.providerCompanyId) ? (
              <CheckIcon aria-hidden="true" data-icon="inline-start" />
            ) : null}
            {extra.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <ToggleGroup
        aria-label={t("question.card.flagsLabel", { question: question.text })}
        disabled={disabled}
        onValueChange={(next) => chooseFlag(next.map(String))}
        size="sm"
        value={state.flag === null ? [] : [state.flag]}
        variant="outline"
      >
        <ToggleGroupItem
          aria-label={t("question.card.skipLabel", { question: question.text })}
          className="min-h-9 lg:min-h-7"
          value="skip"
        >
          {t("question.skip")}
        </ToggleGroupItem>
        <ToggleGroupItem
          aria-label={t("question.card.notSureLabel", {
            question: question.text,
          })}
          className="min-h-9 lg:min-h-7"
          value="unknown"
        >
          {t("question.card.notSure")}
        </ToggleGroupItem>
      </ToggleGroup>
    </Field>
  );
}
