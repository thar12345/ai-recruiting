"use client";

import { useActionState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MinusIcon, XIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { removeSourcingStrategyFilterAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingActionState,
  type SourcingActionErrorCode,
  type SourcingActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingChipView,
  SourcingRankingCriterionView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";
import { useSourcingPollHold } from "./sourcing-status-poller";

const WEIGHT_BADGE_VARIANT = {
  high: "info",
  medium: "secondary",
  low: "outline",
} as const satisfies Record<SourcingRankingCriterionView["weight"], string>;

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree instead of `Product.Role.sourcing`, which is
// what made every dynamic key below "excessively deep" to instantiate.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/**
 * Renders a search-pool chip's label from plain field/value data through
 * `t()`. Duplicated identically in `sourcing-checklist.tsx` (S1, PRO-300)
 * rather than shared: `catalog-usage.test.ts` resolves a dynamic
 * `t(\`...${x}\`)` key only within the same source file as the
 * `useTranslations` call that produced `t`, so splitting this into a
 * third, `t`-as-prop module would make every `strategy.fields.*` /
 * `strategy.chipFormat.*` key it reaches look orphaned.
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

/** F7 (PRO-257). A signal criterion's stored `values`/`companyIds`/`min`/
 * `max`, rendered beside its name so the Ranking tab names the parameters
 * the scorer will read rather than just the signal. Null when the
 * criterion carries none -- `needsDetails` is what the caller shows
 * instead. */
function criterionParamsText(
  t: Translate,
  criterion: SourcingRankingCriterionView,
): string | null {
  if (criterion.values !== null && criterion.values.length > 0) {
    return t("strategy.rankingParamsValues", {
      values: criterion.values.join(", "),
    });
  }
  if (criterion.min !== null || criterion.max !== null) {
    if (criterion.min !== null && criterion.max !== null) {
      return t("strategy.rankingExperienceBoth", {
        max: criterion.max,
        min: criterion.min,
      });
    }
    return criterion.min !== null
      ? t("strategy.rankingExperienceMinOnly", { min: criterion.min })
      : t("strategy.rankingExperienceMaxOnly", { max: criterion.max ?? 0 });
  }
  return null;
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
    "run-active": "actionFeedback.runActive",
    unavailable: "actionFeedback.unavailable",
  } as const satisfies Record<SourcingActionErrorCode, string>;
  return Object.freeze({
    text: t(key[state.code]),
    variant: "destructive" as const,
  });
}

/**
 * The Sourcing tab's stored strategy: Filters and Ranking, read from the
 * database. Removing a chip posts identifiers only through
 * `removeSourcingStrategyFilterAction`; the browser never computes or posts a
 * spec.
 *
 * Every remove button shares one pending flag and one alert region, following
 * the ticket's "smallest clear implementation" -- a per-chip pending state
 * would need one `useActionState` per chip, which is a materially larger
 * client surface for a control that only ever has one request in flight at a
 * time from a single Member's browser.
 */
export function SourcingStrategy({
  archived: roleArchived,
  footer = null,
  view,
}: {
  archived: boolean;
  footer?: ReactNode;
  view: SourcingWorkspaceView;
}) {
  // PRO-327: an archived chat is as read-only as an archived Role.
  const archived = roleArchived || view.threadArchived;
  const t = useTranslations("Product.Role.sourcing");
  // The key is minted per submission rather than rendered into the form: a
  // key shared between chips would let a lost response for one removal replay
  // as the answer to a different one, and a render-time UUID would differ
  // between the server and the browser.
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return removeSourcingStrategyFilterAction(previousState, formData);
    },
    idleSourcingActionState,
  );
  useSourcingPollHold(isPending);
  const canRemove = !archived && view.brainApproved;
  const feedback = actionFeedback(t, state);
  const totalChipCount = view.filterGroups.reduce(
    (total, group) => total + group.chips.length,
    0,
  );

  return (
    <Card className="gap-0 overflow-clip py-0">
      <Tabs defaultValue="filters" className="flex-1 gap-0">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <TabsList aria-label={t("strategy.tabsLabel")}>
            <TabsTrigger value="filters" className="px-3">
              {t("strategy.filtersTab")}
              <Badge variant="secondary" className="h-4 px-1.5">
                {totalChipCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="ranking" className="px-3">
              {t("strategy.rankingTab")}
              <Badge variant="secondary" className="h-4 px-1.5">
                {view.ranking.length}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        {feedback === null ? null : (
          <div className="px-4 pt-3">
            <Alert variant={feedback.variant} role="alert">
              <AlertDescription>{feedback.text}</AlertDescription>
            </Alert>
          </div>
        )}

        <TabsContent value="filters" className="p-4">
          <p className="pb-4 type-caption text-muted-foreground">
            {t("strategy.filtersDescription")}
          </p>
          {!view.hasStrategy ? (
            <p className="rounded-lg border border-dashed p-6 text-center type-body text-muted-foreground">
              {t("strategy.filtersEmptyDescription")}
            </p>
          ) : view.filterGroups.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center type-body text-muted-foreground">
              {t("strategy.filtersEmpty")}
            </p>
          ) : (
            <form action={formAction}>
              <input type="hidden" name="roleId" value={view.roleId} />
              <input
                type="hidden"
                name="threadId"
                value={view.threadId ?? ""}
              />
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
              <dl className="flex flex-col gap-4">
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
            </form>
          )}
          {view.hasStrategy && !canRemove ? (
            <p className="pt-4 type-caption text-muted-foreground">
              {roleArchived
                ? t("strategy.notEditableArchived")
                : view.threadArchived
                  ? t("strategy.notEditableThreadArchived")
                  : t("strategy.notEditableBrainNotApproved")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4 pt-6 type-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-3 rounded-sm border border-primary/30 bg-primary/10"
              />
              {t("strategy.include")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MinusIcon
                aria-hidden="true"
                className="size-3 text-destructive"
              />
              {t("strategy.exclude")}
            </span>
          </div>
        </TabsContent>

        <TabsContent value="ranking" className="p-4">
          <p className="pb-4 type-caption text-muted-foreground">
            {t("strategy.rankingDescription")}
          </p>
          {view.ranking.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center type-body text-muted-foreground">
              {t("strategy.rankingEmpty")}
            </p>
          ) : (
            <ol
              aria-label={t("strategy.rankingListLabel")}
              className="flex flex-col gap-2"
            >
              {view.ranking.map((criterion, index) => {
                const paramsText = criterionParamsText(t, criterion);
                return (
                  <li
                    key={criterion.key}
                    className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted type-caption font-semibold text-muted-foreground"
                    >
                      {t("strategy.rank", { rank: index + 1 })}
                    </span>
                    <span className="min-w-0 flex-1 type-body">
                      <span className="block">
                        {criterion.kind === "signal" &&
                        criterion.signal !== null
                          ? t(`strategy.signals.${criterion.signal}`)
                          : criterion.text}
                      </span>
                      {paramsText === null ? null : (
                        <span className="block type-caption text-muted-foreground">
                          {paramsText}
                        </span>
                      )}
                    </span>
                    {criterion.kind ===
                    "judgement" ? null : criterion.needsDetails ? (
                      <Badge variant="outline">
                        {t("strategy.rankingNeedsDetails")}
                      </Badge>
                    ) : null}
                    <Badge variant={WEIGHT_BADGE_VARIANT[criterion.weight]}>
                      {t(`strategy.weight.${criterion.weight}`)}
                    </Badge>
                  </li>
                );
              })}
            </ol>
          )}
          {view.hasStrategy ? (
            <p className="pt-4 type-caption text-muted-foreground">
              {t("strategy.sortLabel", {
                sort: t(`strategy.sorts.${view.sort}`),
              })}
            </p>
          ) : null}
        </TabsContent>
      </Tabs>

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

      {footer}
    </Card>
  );
}
