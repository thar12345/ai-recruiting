"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";

import type {
  SampleSourcingResult,
  SourcingRejectReason,
} from "../../../sample-data/sourcing";
import { ViewHeading } from "../view-state";
import { CandidateCard } from "./candidate-card";
import { DecidedList, type DecidedEntry } from "./decided-list";

type FocusTarget = { id: string; kind: "card" } | { kind: "empty" };

/**
 * The results waiting for a decision, best verdict first, and what was just
 * decided. After a decision focus moves to the next card, or to the empty
 * state, so keyboard and screen-reader users are not left on a removed button.
 */
export function ReviewQueueView({
  decided,
  onApprove,
  onReject,
  onUndo,
  queue,
}: Readonly<{
  decided: readonly DecidedEntry[];
  onApprove: (resultId: string, shownAtMs: number) => void;
  onReject: (
    resultId: string,
    reasons: readonly SourcingRejectReason[],
    note: string,
    shownAtMs: number,
  ) => void;
  onUndo: (resultId: string) => void;
  queue: readonly SampleSourcingResult[];
}>) {
  const t = useTranslations("V2.Sourcing.queue");
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const emptyRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const queueKey = queue.map((result) => result.id).join(",");

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    if (target.kind === "card") headings.current.get(target.id)?.focus();
    else emptyRef.current?.focus();
  }, [queueKey]);

  function moveFocusFrom(resultId: string) {
    const index = queue.findIndex((result) => result.id === resultId);
    const next = queue[index + 1] ?? queue[index - 1];
    pendingFocus.current =
      next === undefined ? { kind: "empty" } : { kind: "card", id: next.id };
  }

  return (
    <div className="flex flex-col gap-5">
      <ViewHeading title={t("title")} />
      {queue.length === 0 ? (
        <div ref={emptyRef} tabIndex={-1}>
          <V2EmptyState title={t("empty")} />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {queue.map((result) => (
            <CandidateCard
              key={result.id}
              result={result}
              headingRef={(element) => {
                if (element === null) headings.current.delete(result.id);
                else headings.current.set(result.id, element);
              }}
              onApprove={(shownAtMs) => {
                moveFocusFrom(result.id);
                onApprove(result.id, shownAtMs);
              }}
              onReject={(reasons, note, shownAtMs) => {
                moveFocusFrom(result.id);
                onReject(result.id, reasons, note, shownAtMs);
              }}
            />
          ))}
        </div>
      )}
      <DecidedList entries={decided} onUndo={onUndo} />
    </div>
  );
}
