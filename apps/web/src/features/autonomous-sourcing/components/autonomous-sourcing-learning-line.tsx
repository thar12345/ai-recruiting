"use client";

import { useEffect, useRef } from "react";

import { ChevronDownIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  AutonomousSourcingLearningDecisionView,
  AutonomousSourcingLearningLineView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";

import { useAutonomousSourcingLearningEdits } from "./autonomous-sourcing-learning-edits";
import { AutonomousSourcingLearningLineForm } from "./autonomous-sourcing-learning-line-form";

function Decision({
  decision,
}: Readonly<{ decision: AutonomousSourcingLearningDecisionView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const picks = useTranslations(
    "Product.AutonomousSourcing.role.review.decision.picks",
  );
  const verdicts = useTranslations(
    "Product.AutonomousSourcing.role.review.verdict",
  );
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
          {t("decisions.judge", {
            verdict: verdicts(decision.judgeVerdict),
          })}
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
 * One learning: its number, its text and where it came from, the decisions it is
 * based on behind a disclosure, and the ways to change or delete it. Changing it
 * opens the text in place; the form keeps the Member's draft until the list stores
 * it.
 */
export function AutonomousSourcingLearningLine({
  editing,
  line,
  lineMaxLength,
  limit,
  onCancel,
  onDelete,
  onEdit,
  onSaveText,
}: Readonly<{
  editing: boolean;
  line: AutonomousSourcingLearningLineView;
  lineMaxLength: number;
  limit: number;
  onCancel: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onSaveText: (text: string, onStored: () => void) => void;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const { pending } = useAutonomousSourcingLearningEdits();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const wantsFocus = useRef(false);
  const number = line.ordinal + 1;

  // Closing the form hands focus back to the button that opened it. A button is
  // disabled while a save is on its way, so the focus waits for the answer.
  useEffect(() => {
    if (wasEditing.current && !editing) wantsFocus.current = true;
    wasEditing.current = editing;
    if (wantsFocus.current && !pending) {
      wantsFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing, pending]);

  const origin =
    line.originKind === "agent" ? "agent" : line.edited ? "edited" : "human";

  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="w-6 shrink-0 text-right type-label text-muted-foreground"
        >
          {number}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {editing ? (
            <AutonomousSourcingLearningLineForm
              initialText={line.text}
              limit={limit}
              lineNumber={number}
              maxLength={lineMaxLength}
              mode="edit"
              onCancel={onCancel}
              onSubmit={onSaveText}
            />
          ) : (
            <p className="type-reading break-words">{line.text}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{t(`origin.${origin}`)}</Badge>
          </div>
          {line.decisions.length === 0 ? null : (
            <Collapsible>
              <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
                <ChevronDownIcon data-icon="inline-start" aria-hidden="true" />
                {t("decisions.toggle", { count: line.decisions.length })}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul
                  aria-label={t("decisions.listLabel")}
                  className="mt-2 flex flex-col gap-2"
                >
                  {line.decisions.map((decision) => (
                    <Decision decision={decision} key={decision.decisionId} />
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
        {editing ? null : (
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <Button
              aria-label={t("edit.actionLabel", { line: number })}
              disabled={pending}
              onClick={onEdit}
              ref={editButton}
              size="sm"
              type="button"
              variant="outline"
            >
              <PencilIcon data-icon="inline-start" aria-hidden="true" />
              {t("edit.action")}
            </Button>
            <Button
              aria-label={t("delete.actionLabel", { line: number })}
              disabled={pending}
              onClick={onDelete}
              size="sm"
              type="button"
              variant="outline"
            >
              <Trash2Icon data-icon="inline-start" aria-hidden="true" />
              {t("delete.action")}
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}
