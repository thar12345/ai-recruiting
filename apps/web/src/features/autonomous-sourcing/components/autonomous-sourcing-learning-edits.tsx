"use client";

import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { useTranslations } from "next-intl";

import {
  idleAutonomousSourcingLearningActionState,
  type AutonomousSourcingLearningActionError,
  type AutonomousSourcingLearningActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-learning-action-state";
import { saveAutonomousSourcingLearningsAction } from "@/features/autonomous-sourcing/autonomous-sourcing-learning-actions";
import type { AutonomousSourcingLearningsScreenView } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-state";
import { cn } from "@/lib/utils";

/** One line of the list to save, with the number the screen shows it under. */
export type AutonomousSourcingLearningEntry = Readonly<{
  /** The line of the version on screen this one comes from; null for a new line. */
  sourceLineId: string | null;
  text: string;
  /** The number the Member sees, from one, so a refusal can name the right line. */
  line: number;
}>;

type Edits = Readonly<{
  /** True while a save is on its way, so every control waits for it. */
  pending: boolean;
  /** The id of the one status sentence, so a field can point at it. */
  statusId: string;
  /** True while the last answer was a refusal the status sentence explains. */
  failed: boolean;
  /** Saves the whole list. Calls `onStored` once the list holds the change. */
  save: (
    entries: readonly AutonomousSourcingLearningEntry[],
    onStored: () => void,
  ) => void;
}>;

const EditsContext = createContext<Edits | null>(null);

export function useAutonomousSourcingLearningEdits(): Edits {
  const edits = useContext(EditsContext);
  if (edits === null) {
    throw new Error("Learning edits are only available inside their provider.");
  }
  return edits;
}

type Said = Readonly<{ failed: boolean; sentence: string }>;

const simpleErrors = {
  conflict: "conflict",
  invalid: "invalid",
  not_found: "notFound",
  stale: "stale",
  unavailable: "unavailable",
} as const;

/**
 * Carries the one save every change of the list makes, and the one status region
 * that says what the last of them did. Each change holds one idempotency key for as
 * long as its answer is unknown, so pressing the same button again after a failure
 * repeats the request instead of making a new one; a definite answer, or a list
 * that has moved on to a new lock version, starts a new key. A stale save leaves
 * the drafts the forms hold alone, so the Member can make the change again on the
 * refreshed list.
 */
export function AutonomousSourcingLearningEdits({
  children,
  view,
}: Readonly<{
  children: ReactNode;
  view: AutonomousSourcingLearningsScreenView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<Said | null>(null);
  const statusId = useId();
  const keys = useRef(new Map<string, string>());

  function keyFor(intentId: string): string {
    const key = keys.current.get(intentId) ?? crypto.randomUUID();
    keys.current.set(intentId, key);
    return key;
  }

  function sentenceFor(
    refusal: AutonomousSourcingLearningActionError,
    entries: readonly AutonomousSourcingLearningEntry[],
  ): string {
    const lineOf = (index: number) => entries[index]?.line ?? index + 1;
    switch (refusal.code) {
      case "too_many_lines":
        return t("errors.tooManyLines", { limit: refusal.limit });
      case "protected_attribute":
        return refusal.findings
          .map((finding) =>
            t("errors.protectedAttribute", {
              category: t(`categories.${finding.category}`),
              line: lineOf(finding.index),
            }),
          )
          .join(" ");
      case "empty_line":
        return t("errors.emptyLine", { line: lineOf(refusal.index) });
      case "line_too_long":
        return t("errors.lineTooLong", {
          line: lineOf(refusal.index),
          max: view.lineMaxLength,
        });
      case "duplicate_line":
        return t("errors.duplicateLine", {
          first: lineOf(refusal.firstIndex),
          line: lineOf(refusal.index),
        });
      default:
        return t(`errors.${simpleErrors[refusal.code]}`);
    }
  }

  function save(
    entries: readonly AutonomousSourcingLearningEntry[],
    onStored: () => void,
  ) {
    const lines = entries.map((entry) => ({
      sourceLineId: entry.sourceLineId,
      text: entry.text,
    }));
    const encoded = JSON.stringify(lines);
    const intentId = `${view.versionId ?? ""}:${view.lockVersion}:${encoded}`;
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("expectedVersionId", view.versionId ?? "");
    formData.set("expectedLockVersion", view.lockVersion);
    formData.set("lines", encoded);
    formData.set("idempotencyKey", keyFor(intentId));
    startTransition(async () => {
      let state: AutonomousSourcingLearningActionState;
      try {
        state = await saveAutonomousSourcingLearningsAction(
          idleAutonomousSourcingLearningActionState,
          formData,
        );
      } catch {
        state = { code: "unavailable", status: "error" };
      }
      if (state.status === "idle") return;
      if (state.status === "success" || state.code !== "unavailable") {
        keys.current.delete(intentId);
      }
      if (state.status === "error") {
        setSaid({ failed: true, sentence: sentenceFor(state, entries) });
        return;
      }
      setSaid({
        failed: false,
        sentence: t(state.edit === "saved" ? "saved" : "unchanged"),
      });
      onStored();
    });
  }

  return (
    <EditsContext.Provider
      value={{ failed: said?.failed ?? false, pending, save, statusId }}
    >
      <div className="flex flex-col gap-4">
        <div role="status">
          {said === null ? null : (
            <p
              className={cn("type-body", {
                "text-destructive": said.failed,
                "text-muted-foreground": !said.failed,
              })}
              id={statusId}
            >
              {said.sentence}
            </p>
          )}
        </div>
        {children}
      </div>
    </EditsContext.Provider>
  );
}
