"use client";

import { useId, useRef, useState, type RefObject } from "react";

import { LightbulbIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type {
  AutonomousSourcingLearningLineView,
  AutonomousSourcingLearningsScreenView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";
import type { AutonomousSourcingRoleBrainSuggestionsState } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";

import { AutonomousSourcingLearningDeleteDialog } from "./autonomous-sourcing-learning-delete-dialog";
import {
  AutonomousSourcingLearningEdits,
  useAutonomousSourcingLearningEdits,
  type AutonomousSourcingLearningEntry,
} from "./autonomous-sourcing-learning-edits";
import { AutonomousSourcingLearningLine } from "./autonomous-sourcing-learning-line";
import { AutonomousSourcingLearningLineForm } from "./autonomous-sourcing-learning-line-form";
import { AutonomousSourcingRoleBrainSuggestionsSection } from "./autonomous-sourcing-role-brain-suggestions-section";

function existing(
  line: AutonomousSourcingLearningLineView,
): AutonomousSourcingLearningEntry {
  return { line: line.ordinal + 1, sourceLineId: line.lineId, text: line.text };
}

function Learnings({
  headingRef,
  view,
}: Readonly<{
  headingRef: RefObject<HTMLHeadingElement | null>;
  view: AutonomousSourcingLearningsScreenView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const { save } = useAutonomousSourcingLearningEdits();
  const headingId = useId();
  // Lines are found by their stable key, which follows a line from one version
  // to the next, so a draft and an open form survive the page refreshing.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const deleting =
    view.lines.find((line) => line.stableKey === deletingKey) ?? null;
  const atLimit = view.lines.length >= view.lineLimit;

  function saveText(
    line: AutonomousSourcingLearningLineView,
    text: string,
    onStored: () => void,
  ) {
    save(
      view.lines.map((other) =>
        other.stableKey === line.stableKey
          ? { ...existing(other), text }
          : existing(other),
      ),
      () => {
        setEditingKey(null);
        onStored();
      },
    );
  }

  function remove(line: AutonomousSourcingLearningLineView) {
    save(
      view.lines
        .filter((other) => other.stableKey !== line.stableKey)
        .map(existing),
      () => headingRef.current?.focus(),
    );
  }

  function add(text: string, onStored: () => void) {
    save(
      [
        ...view.lines.map(existing),
        { line: view.lines.length + 1, sourceLineId: null, text },
      ],
      onStored,
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2
          className="type-section-title outline-none"
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
        >
          {t("title")}
        </h2>
        <p className="type-body text-muted-foreground">{t("description")}</p>
        {view.versionNumber === null || view.savedAt === null ? null : (
          <p className="type-body text-muted-foreground">
            {t("version", {
              date: new Date(view.savedAt),
              name: view.savedByName ?? "",
              origin: view.source ?? "",
              version: view.versionNumber,
            })}
          </p>
        )}
      </div>
      {view.lines.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LightbulbIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ol
          aria-label={t("listLabel")}
          className="divide-y rounded-lg border bg-card px-4"
        >
          {view.lines.map((line) => (
            <AutonomousSourcingLearningLine
              editing={editingKey === line.stableKey}
              key={line.stableKey}
              limit={view.lineLimit}
              line={line}
              lineMaxLength={view.lineMaxLength}
              onCancel={() => setEditingKey(null)}
              onDelete={() => setDeletingKey(line.stableKey)}
              onEdit={() => setEditingKey(line.stableKey)}
              onSaveText={(text, onStored) => saveText(line, text, onStored)}
            />
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-3">
        <h3 className="font-heading type-card-title font-semibold">
          {t("add.heading")}
        </h3>
        <AutonomousSourcingLearningLineForm
          atLimit={atLimit}
          count={view.lines.length}
          limit={view.lineLimit}
          lineNumber={view.lines.length + 1}
          maxLength={view.lineMaxLength}
          mode="add"
          onSubmit={add}
        />
      </div>
      {deleting === null ? null : (
        <AutonomousSourcingLearningDeleteDialog
          line={deleting}
          onClose={() => setDeletingKey(null)}
          onConfirm={() => remove(deleting)}
        />
      )}
    </section>
  );
}

/**
 * A Role's learnings: the numbered list with where each line came from and the
 * decisions it is based on, a form to add one, and the way to change or delete
 * each. Every change saves the whole list under the version and lock version the
 * page shows, and one status region says what the last save did. Above the list,
 * the Role Brain suggestions say where the Members keep disagreeing with the judge;
 * they load on their own, so a failed read of them leaves the learnings usable.
 */
export function AutonomousSourcingLearningsScreen({
  suggestions,
  view,
}: Readonly<{
  suggestions: AutonomousSourcingRoleBrainSuggestionsState;
  view: AutonomousSourcingLearningsScreenView;
}>) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <div className="flex flex-col gap-8">
      <AutonomousSourcingRoleBrainSuggestionsSection state={suggestions} />
      <AutonomousSourcingLearningEdits view={view}>
        <Learnings headingRef={headingRef} view={view} />
      </AutonomousSourcingLearningEdits>
    </div>
  );
}
