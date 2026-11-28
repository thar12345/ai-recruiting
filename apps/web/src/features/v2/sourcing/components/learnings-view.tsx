"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type { SampleLearning } from "../../sample-data/sourcing";
import { ViewHeading } from "./view-state";

/**
 * What the agent has learned from decisions, and one pending suggestion to
 * change the brief. Accepting a suggestion only marks it done: the Role Brain
 * is edited by hand, and suggestions never change it on their own.
 */
export function LearningsView({
  learnings,
  onResolveSuggestion,
  suggestion,
  suggestionOutcome,
}: Readonly<{
  learnings: readonly SampleLearning[];
  onResolveSuggestion: (outcome: "accepted" | "dismissed") => void;
  suggestion: { evidence: string; id: string; text: string } | null;
  suggestionOutcome: "accepted" | "dismissed" | null;
}>) {
  const t = useTranslations("V2.Sourcing.learnings");
  const suggestionId = useId();

  return (
    <div className="flex flex-col gap-5">
      <ViewHeading title={t("title")} description={t("description")} />
      {suggestion !== null && suggestionOutcome === null ? (
        <section aria-labelledby={suggestionId}>
          <V2Card className="flex flex-col gap-3 p-5">
            <p className="type-v2-label tracking-table-heading text-v2-muted-foreground uppercase">
              {t("suggestion.eyebrow")}
            </p>
            <h3 id={suggestionId} className="type-v2-section-title">
              {suggestion.text}
            </h3>
            <p className="text-v2-muted-foreground">{suggestion.evidence}</p>
            <div className="flex flex-wrap gap-2">
              <V2PillButton onClick={() => onResolveSuggestion("accepted")}>
                {t("suggestion.accept")}
              </V2PillButton>
              <V2PillButton
                variant="secondary"
                onClick={() => onResolveSuggestion("dismissed")}
              >
                {t("suggestion.dismiss")}
              </V2PillButton>
            </div>
          </V2Card>
        </section>
      ) : null}
      <div role="status">
        {suggestionOutcome === null ? null : (
          <p className="rounded-[1rem] bg-v2-accent-tint px-4 py-3 text-v2-accent">
            {t(`suggestion.${suggestionOutcome}`)}
          </p>
        )}
      </div>
      {learnings.length === 0 ? (
        <V2EmptyState title={t("empty")} />
      ) : (
        <V2Card>
          <ul>
            {learnings.map((learning) => (
              <li
                key={learning.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-v2-border px-5 py-3.5 first:border-t-0"
              >
                <span className="min-w-0 flex-1 basis-80">{learning.text}</span>
                <span className="type-v2-small text-v2-muted-foreground tabular-nums">
                  {t("decisions", { count: learning.decisions })}
                </span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {learning.author.kind === "agent"
                    ? t("authorAgent")
                    : learning.author.name}
                </span>
              </li>
            ))}
          </ul>
        </V2Card>
      )}
    </div>
  );
}
