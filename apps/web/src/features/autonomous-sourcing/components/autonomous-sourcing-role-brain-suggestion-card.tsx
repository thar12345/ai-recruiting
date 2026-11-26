"use client";

import type { Route } from "next";
import Link from "next/link";
import { ChevronDownIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  AutonomousSourcingRoleBrainSuggestionDecisionView,
  AutonomousSourcingRoleBrainSuggestionView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";

function Decision({
  decision,
}: Readonly<{ decision: AutonomousSourcingRoleBrainSuggestionDecisionView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const picks = useTranslations(
    "Product.AutonomousSourcing.role.review.decision.picks",
  );
  const verdicts = useTranslations(
    "Product.AutonomousSourcing.role.review.verdict",
  );
  const review = useTranslations("Product.AutonomousSourcing.role.review");
  const format = useFormatter();
  return (
    <li className="flex flex-col gap-1 rounded-md bg-muted p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={decision.decision === "approved" ? "success" : "destructive"}
        >
          {t(`decisions.${decision.decision}`)}
        </Badge>
        <span className="type-caption text-muted-foreground">
          {t("decisions.decided", { date: new Date(decision.decidedAt) })}
        </span>
        {decision.rejectSample ? (
          <Badge variant="outline">{review("aiRejected")}</Badge>
        ) : null}
        {decision.superseded ? (
          <Badge variant="warning">{t("decisions.superseded")}</Badge>
        ) : null}
      </div>
      <p className="type-body">
        {decision.quickPicks.length === 0
          ? t("decisions.noReason")
          : t("decisions.reasons", {
              reasons: format.list(
                decision.quickPicks.map((pick) => picks(pick)),
                { type: "conjunction" },
              ),
            })}
      </p>
      {decision.judgeVerdict === null ? null : (
        <p className="type-body text-muted-foreground">
          {t("decisions.judge", { verdict: verdicts(decision.judgeVerdict) })}
        </p>
      )}
      {decision.note === null ? null : (
        <p className="type-body break-words">
          {t("decisions.note", { note: decision.note })}
        </p>
      )}
    </li>
  );
}

/**
 * One Role Brain suggestion: the sentence the engine can honestly say, built from
 * the kind, how many decisions it cites and the must-have or quick pick, the
 * decisions it is based on behind a disclosure, and, while it is open and current,
 * the way to the Role Overview and Dismiss and Mark done. A closed or out of date
 * suggestion has no actions. Nothing here edits the Role Brain.
 */
export function AutonomousSourcingRoleBrainSuggestionCard({
  onResolve,
  pending,
  roleId,
  suggestion,
}: Readonly<{
  /** Absent when the card is read-only. */
  onResolve?: (resolution: "dismissed" | "done") => void;
  pending: boolean;
  roleId: string;
  suggestion: AutonomousSourcingRoleBrainSuggestionView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const picks = useTranslations(
    "Product.AutonomousSourcing.role.review.decision.picks",
  );
  const sentenceId = useId();
  const closedOn =
    suggestion.resolvedAt === null ? null : new Date(suggestion.resolvedAt);

  const subject =
    suggestion.mustHave?.text ??
    (suggestion.quickPick === null ? "" : picks(suggestion.quickPick));
  const sentence =
    suggestion.kind === "approved_missing_must_have"
      ? t("suggestions.approvedMissingMustHave", {
          count: suggestion.evidenceCount,
          mustHave: subject,
        })
      : t("suggestions.rejectedMeetingAll", {
          count: suggestion.evidenceCount,
          reason: subject,
        });
  const actionable =
    onResolve !== undefined &&
    suggestion.status === "open" &&
    !suggestion.outOfDate;

  return (
    <li
      aria-labelledby={sentenceId}
      className="flex flex-col gap-3 py-4"
      data-suggestion-id={suggestion.suggestionId}
    >
      <div className="flex flex-wrap items-center gap-2">
        {suggestion.outOfDate ? (
          <Badge variant="warning">{t("suggestions.badges.outOfDate")}</Badge>
        ) : null}
        {suggestion.status === "dismissed" ? (
          <Badge variant="secondary">{t("suggestions.badges.dismissed")}</Badge>
        ) : null}
        {suggestion.status === "done" ? (
          <Badge variant="success">{t("suggestions.badges.done")}</Badge>
        ) : null}
      </div>
      <p className="type-reading break-words" id={sentenceId}>
        {sentence}
      </p>
      <div className="flex flex-col gap-1">
        <p className="type-caption text-muted-foreground">
          {t("suggestions.raised", {
            date: new Date(suggestion.raisedAt),
            version: suggestion.roleBrainVersionNumber,
          })}
        </p>
        {suggestion.currentEvidenceCount < suggestion.evidenceCount ? (
          <p className="type-caption text-muted-foreground">
            {t("suggestions.current", {
              count: suggestion.evidenceCount,
              current: suggestion.currentEvidenceCount,
            })}
          </p>
        ) : null}
        {suggestion.outOfDate ? (
          <p className="type-body text-muted-foreground">
            {t("suggestions.outOfDate")}
          </p>
        ) : null}
        {closedOn === null || suggestion.status === "open" ? null : (
          <p className="type-caption text-muted-foreground">
            {t(`suggestions.closed.${suggestion.status}`, {
              date: closedOn,
              name: suggestion.resolvedByName ?? "",
            })}
          </p>
        )}
      </div>
      {suggestion.decisions.length === 0 ? null : (
        <Collapsible>
          <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
            <ChevronDownIcon data-icon="inline-start" aria-hidden="true" />
            {t("decisions.toggle", { count: suggestion.evidenceCount })}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul
              aria-label={t("decisions.listLabel")}
              className="mt-2 flex flex-col gap-2"
            >
              {suggestion.decisions.map((decision) => (
                <Decision decision={decision} key={decision.decisionId} />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
      {actionable ? (
        <div className="flex flex-wrap gap-2">
          <Button
            aria-label={t("suggestions.overviewLabel", { subject })}
            nativeButton={false}
            render={<Link href={`/roles/${roleId}` as Route} />}
            role="link"
            size="sm"
            variant="outline"
          >
            {t("suggestions.overview")}
          </Button>
          <Button
            aria-label={t("suggestions.dismissLabel", { subject })}
            disabled={pending}
            onClick={() => onResolve("dismissed")}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("suggestions.dismiss")}
          </Button>
          <Button
            aria-label={t("suggestions.markDoneLabel", { subject })}
            disabled={pending}
            onClick={() => onResolve("done")}
            size="sm"
            type="button"
          >
            {t("suggestions.markDone")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
