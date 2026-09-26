"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { MinusIcon, XIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

import { removeSourcingStrategyFilterAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingActionState,
  type SourcingActionErrorCode,
  type SourcingActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingChecklistRequirementView,
  SourcingChipView,
  SourcingRankingCriterionView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import type { SourcingChecklistRule } from "@provena/contracts";
import { cn } from "@/lib/utils";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree instead of `Product.Role.sourcing`, the same
// reason `sourcing-strategy.tsx` pins it.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/**
 * Renders a search-pool chip's label from plain field/value data through
 * `t()`. Duplicated identically in `sourcing-strategy.tsx`: see that file's
 * own copy for why (`catalog-usage.test.ts` resolves a dynamic
 * `t(\`...${x}\`)` key only within the file that calls `useTranslations`).
 */
function chipLabel(t: Translate, chip: SourcingChipView): string {
  switch (chip.format) {
    case "value":
      return chip.value ?? "";
    case "range": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      const range =
        chip.min !== null && chip.max !== null
          ? t("strategy.chipFormat.rangeBoth", {
              max: chip.max,
              min: chip.min,
            })
          : chip.min !== null
            ? t("strategy.chipFormat.rangeMinOnly", { min: chip.min })
            : t("strategy.chipFormat.rangeMaxOnly", { max: chip.max ?? 0 });
      return `${fieldLabel}: ${range}`;
    }
    case "months": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      const months =
        chip.min !== null && chip.max !== null
          ? t("strategy.chipFormat.monthsBoth", {
              max: chip.max,
              min: chip.min,
            })
          : chip.min !== null
            ? t("strategy.chipFormat.monthsMinOnly", { min: chip.min })
            : t("strategy.chipFormat.monthsMaxOnly", { max: chip.max ?? 0 });
      return `${fieldLabel}: ${months}`;
    }
    case "radius": {
      const fieldLabel = t(`strategy.fields.${chip.field}`);
      return `${fieldLabel}: ${t("strategy.chipFormat.radius", {
        radius: chip.radiusKm ?? 0,
        value: chip.value ?? "",
      })}`;
    }
    case "flag":
      return t(`strategy.fields.${chip.field}`);
  }
}

function FilterChip({
  canRemove,
  chip,
  isPending,
  t,
}: {
  canRemove: boolean;
  chip: SourcingChipView;
  isPending: boolean;
  t: Translate;
}) {
  const excluded = chip.mode === "exclude";
  const label = chipLabel(t, chip);

  return (
    <li
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border pr-1 pl-2.5 type-control font-semibold",
        excluded
          ? "border-dashed border-destructive/40 bg-destructive/5 text-destructive"
          : "border-primary/30 bg-primary/10 text-foreground",
      )}
    >
      {excluded ? (
        <MinusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      <span className="truncate">
        {excluded ? (
          <>
            <span className="sr-only">
              {t("strategy.excludedValue", { value: label })}
            </span>
            <span aria-hidden="true">{label}</span>
          </>
        ) : (
          label
        )}
      </span>
      {canRemove ? (
        <Button
          type="submit"
          name="chipKey"
          value={chip.key}
          variant="ghost"
          size="icon-xs"
          aria-label={
            isPending
              ? t("strategy.removingFilter", { value: label })
              : t("strategy.removeFilter", { value: label })
          }
          className="text-current hover:bg-foreground/10"
          disabled={isPending}
        >
          <XIcon aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

const WEIGHT_BADGE_VARIANT = {
  high: "info",
  medium: "secondary",
  low: "outline",
} as const satisfies Record<SourcingRankingCriterionView["weight"], string>;

/**
 * S1 (PRO-300). `rule` is passed through from `toSourcingChecklistView`
 * unmodified -- plain data closed by `sourcingChecklistRuleSchema` -- so this
 * is the one place a requirement's rule tree becomes English, through `t()`
 * rather than a stored string, mirroring `chipLabel`'s own approach to a
 * legacy filter chip.
 */
function describeChecklistRule(
  t: Translate,
  rule: SourcingChecklistRule,
): string {
  if (rule.kind === "group") {
    const parts = rule.rules.map((child) => describeChecklistRule(t, child));
    if (rule.op === "not") {
      return t("checklist.rule.groupNot", { rule: parts[0] ?? "" });
    }
    return parts.join(
      rule.op === "and"
        ? t("checklist.rule.groupAnd")
        : t("checklist.rule.groupOr"),
    );
  }
  switch (rule.kind) {
    case "employer": {
      const values = rule.values.join(", ");
      const key =
        rule.quantifier === "current"
          ? "checklist.rule.employerCurrent"
          : rule.quantifier === "past"
            ? "checklist.rule.employerPast"
            : "checklist.rule.employerAny";
      return t(key, { values });
    }
    case "role_tenure_months":
      return describeBoundedRule(t, "roleTenure", rule.min, rule.max);
    case "company_tenure_months":
      return describeBoundedRule(t, "companyTenure", rule.min, rule.max);
    case "years_of_experience":
      return describeBoundedRule(t, "yearsOfExperience", rule.min, rule.max);
    case "promotion_count":
      return describeBoundedRule(t, "promotionCount", rule.min, rule.max);
    case "title_held": {
      const values = rule.values.join(", ");
      return rule.scope === "current"
        ? t("checklist.rule.titleHeldCurrent", { values })
        : t("checklist.rule.titleHeldAny", { values });
    }
    case "school":
      return t("checklist.rule.school", { values: rule.values.join(", ") });
  }
}

function describeBoundedRule(
  t: Translate,
  prefix:
    "roleTenure" | "companyTenure" | "yearsOfExperience" | "promotionCount",
  min: number | null,
  max: number | null,
): string {
  if (min !== null && max !== null) {
    return t(`checklist.rule.${prefix}Both`, { max, min });
  }
  if (min !== null) return t(`checklist.rule.${prefix}Min`, { min });
  return t(`checklist.rule.${prefix}Max`, { max: max ?? 0 });
}

function describeAllowance(
  t: Translate,
  requirement: SourcingChecklistRequirementView,
): string | null {
  const { allowanceMaxMonths: max, allowanceMinMonths: min } = requirement;
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min === max) {
    return t("checklist.allowance.symmetric", { months: min });
  }
  if (min !== null && max !== null) {
    return t("checklist.allowance.asymmetric", { max, min });
  }
  if (min !== null) return t("checklist.allowance.minOnly", { min });
  return t("checklist.allowance.maxOnly", { max: max ?? 0 });
}

function actionFeedback(
  t: Translate,
  state: SourcingActionState,
): Readonly<{ text: string; variant: "destructive" | "success" }> | null {
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return Object.freeze({
      text: t("actionFeedback.saved", { number: state.versionNumber }),
      variant: "success" as const,
    });
  }
  const key = {
    conflict: "actionFeedback.conflict",
    "invalid-request": "actionFeedback.invalidRequest",
    "not-found": "actionFeedback.notFound",
    "role-brain-not-approved": "actionFeedback.roleBrainNotApproved",
    "role-locked": "actionFeedback.roleLocked",
    unavailable: "actionFeedback.unavailable",
  } as const satisfies Record<SourcingActionErrorCode, string>;
  return Object.freeze({
    text: t(key[state.code]),
    variant: "destructive" as const,
  });
}

function RemoveButton({
  isPending,
  label,
  name,
  removingLabel,
  value,
}: {
  isPending: boolean;
  label: string;
  name: "chipKey";
  removingLabel: string;
  value: string;
}) {
  return (
    <Button
      type="submit"
      name={name}
      value={value}
      variant="ghost"
      size="icon-xs"
      aria-label={isPending ? removingLabel : label}
      className="text-current hover:bg-foreground/10"
      disabled={isPending}
    >
      <XIcon aria-hidden="true" />
    </Button>
  );
}

/**
 * S2 (PRO-301): the current run's own per-requirement pass count, shown only
 * when that run's pinned strategy version still equals the one being edited
 * (otherwise the requirement ids may not even correspond) and it has scanned
 * at least one page.
 */
function requirementPassedCount(
  view: SourcingWorkspaceView,
  requirementId: string,
): number | null {
  const run = view.latestRun;
  if (
    run === null ||
    run.strategyVersionId !== view.currentVersionId ||
    run.scannedCount === null ||
    run.scannedCount <= 0
  ) {
    return null;
  }
  return (
    run.requirementPassCounts.find((entry) => entry.id === requirementId)
      ?.passedCount ?? 0
  );
}

function RequirementRow({
  canRemove,
  isPending,
  passedCount,
  requirement,
  t,
}: {
  canRemove: boolean;
  isPending: boolean;
  /** S2 (PRO-301): how many of the current run's scanned rows passed this
   * requirement on its own, independent of the other requirements. Null
   * when no run has scanned this exact version yet. */
  passedCount: number | null;
  requirement: SourcingChecklistRequirementView;
  t: Translate;
}) {
  const allowanceText = describeAllowance(t, requirement);
  const ruleText = describeChecklistRule(t, requirement.rule);
  const ruleLine =
    allowanceText === null
      ? ruleText
      : t("checklist.rule.withAllowance", {
          allowance: allowanceText,
          rule: ruleText,
        });
  const originBadge =
    requirement.origin === "assumed"
      ? t("checklist.origin.assumed")
      : requirement.origin === "chosen" || requirement.origin === "member"
        ? t("checklist.origin.chosen")
        : null;

  return (
    <li className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1 type-body">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {requirement.label}
          {originBadge === null ? null : (
            <Badge variant="outline">{originBadge}</Badge>
          )}
        </p>
        <p className="type-caption text-muted-foreground">{ruleLine}</p>
        {passedCount === null ? null : (
          <p className="type-caption text-muted-foreground">
            {t("checklist.requirementPassedCount", { passedCount })}
          </p>
        )}
      </div>
      {canRemove ? (
        <RemoveButton
          isPending={isPending}
          label={t("checklist.removeRequirement", { label: requirement.label })}
          name="chipKey"
          removingLabel={t("checklist.removingRequirement", {
            label: requirement.label,
          })}
          value={`requirement|${requirement.id}`}
        />
      ) : null}
    </li>
  );
}

function PreferenceRow({
  canRemove,
  criterion,
  isPending,
  t,
}: {
  canRemove: boolean;
  criterion: SourcingRankingCriterionView;
  isPending: boolean;
  t: Translate;
}) {
  const label =
    criterion.kind === "signal" && criterion.signal !== null
      ? t(`strategy.signals.${criterion.signal}`)
      : (criterion.text ?? "");
  return (
    <li className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5">
      <span className="min-w-0 flex-1 type-body">{label}</span>
      <Badge variant={WEIGHT_BADGE_VARIANT[criterion.weight]}>
        {t(`strategy.weight.${criterion.weight}`)}
      </Badge>
      {canRemove ? (
        <RemoveButton
          isPending={isPending}
          label={t("checklist.removePreference", { label })}
          name="chipKey"
          removingLabel={t("checklist.removingPreference", { label })}
          value={`preference|${criterion.key}`}
        />
      ) : null}
    </li>
  );
}

/**
 * S1 (PRO-300). A checklist version's Sourcing card: three always-visible
 * sections -- Search pool (the same recall-safe filter chips a legacy
 * version shows), Requirements (code-checked at run time, near-miss banded)
 * and Preferences (ranks what passes) -- in place of
 * `sourcing-strategy.tsx`'s Filters/Ranking tabs, which remain the reader for
 * a legacy version. Every row shares one remove action and one pending/alert
 * region, following `SourcingStrategy`'s own "one request in flight" choice.
 */
export function SourcingChecklist({
  archived,
  view,
}: {
  archived: boolean;
  view: SourcingWorkspaceView;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return removeSourcingStrategyFilterAction(previousState, formData);
    },
    idleSourcingActionState,
  );
  const canRemove = !archived && view.brainApproved;
  const feedback = actionFeedback(t, state);

  return (
    <Card className="min-h-0 gap-0 py-0">
      <div className="border-b px-4 py-3">
        <h2 className="type-section-title">{t("checklist.title")}</h2>
      </div>

      {feedback === null ? null : (
        <div className="px-4 pt-3">
          <Alert variant={feedback.variant} role="alert">
            <AlertDescription>{feedback.text}</AlertDescription>
          </Alert>
        </div>
      )}

      <form
        action={formAction}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4"
      >
        <input type="hidden" name="roleId" value={view.roleId} />
        <input
          type="hidden"
          name="currentVersionId"
          value={view.currentVersionId ?? ""}
        />
        <input
          type="hidden"
          name="lockVersion"
          value={view.lockVersion ?? ""}
        />

        <section aria-labelledby="checklist-pool-heading">
          <h3
            id="checklist-pool-heading"
            className="pb-1 type-label font-medium"
          >
            {t("checklist.sections.pool")}
          </h3>
          <p className="pb-3 type-caption text-muted-foreground">
            {t("checklist.sections.poolDescription")}
          </p>
          {view.filterGroups.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
              {t("strategy.filtersEmpty")}
            </p>
          ) : (
            <dl className="flex flex-col gap-3">
              {view.filterGroups.map((group) => (
                <div
                  key={group.group}
                  className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4"
                >
                  <dt className="type-label text-muted-foreground sm:h-8">
                    {t(`strategy.groups.${group.group}`)}
                  </dt>
                  <dd>
                    <ul className="flex flex-wrap gap-2">
                      {group.chips.map((chip) => (
                        <FilterChip
                          key={chip.key}
                          chip={chip}
                          canRemove={canRemove}
                          isPending={isPending}
                          t={t}
                        />
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section aria-labelledby="checklist-requirements-heading">
          <h3
            id="checklist-requirements-heading"
            className="pb-1 type-label font-medium"
          >
            {t("checklist.sections.requirements")}
          </h3>
          <p className="pb-3 type-caption text-muted-foreground">
            {t("checklist.sections.requirementsDescription")}
          </p>
          {view.checklistRequirements.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
              {t("checklist.requirementsEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {view.checklistRequirements.map((requirement) => (
                <RequirementRow
                  key={requirement.id}
                  canRemove={canRemove}
                  isPending={isPending}
                  passedCount={requirementPassedCount(view, requirement.id)}
                  requirement={requirement}
                  t={t}
                />
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="checklist-preferences-heading">
          <h3
            id="checklist-preferences-heading"
            className="pb-1 type-label font-medium"
          >
            {t("checklist.sections.preferences")}
          </h3>
          <p className="pb-3 type-caption text-muted-foreground">
            {t("checklist.sections.preferencesDescription")}
          </p>
          {view.ranking.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
              {t("checklist.preferencesEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {view.ranking.map((criterion) => (
                <PreferenceRow
                  key={criterion.key}
                  canRemove={canRemove}
                  criterion={criterion}
                  isPending={isPending}
                  t={t}
                />
              ))}
            </ul>
          )}
        </section>
      </form>

      {view.hasStrategy && !canRemove ? (
        <p className="px-4 pb-4 type-caption text-muted-foreground">
          {archived
            ? t("strategy.notEditableArchived")
            : t("strategy.notEditableBrainNotApproved")}
        </p>
      ) : null}

      {view.versionMeta === null ? null : (
        <p className="border-t px-4 py-2 type-caption text-muted-foreground">
          {view.versionMeta.source === "prompt_generated"
            ? t("strategy.versionMetaFromChat", {
                number: view.versionMeta.versionNumber,
              })
            : view.versionMeta.createdByName === null
              ? t("strategy.versionMetaUnknownAuthor", {
                  number: view.versionMeta.versionNumber,
                })
              : t("strategy.versionMeta", {
                  name: view.versionMeta.createdByName,
                  number: view.versionMeta.versionNumber,
                })}
        </p>
      )}
    </Card>
  );
}
