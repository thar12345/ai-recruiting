import type { ReactNode } from "react";

import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import { CompensationBudgetSummary } from "@/features/roles/components/candidate-review/compensation-budget-summary";
import type { SearchPromptChange } from "@/features/chat/search-prompt-changes";
import {
  searchPromptSegments,
  type SearchPromptSegment,
} from "@/features/chat/search-prompt-segments";
import type { SourcingSearchProposalModel } from "@/features/chat/tool-result-view-model";
import { cn } from "@/lib/utils";

/** An underline the Member's own words never get; solid and dashed tell the two sources apart. */
const inferredStyle = "underline decoration-foreground underline-offset-4";
const roleBrainStyle = `${inferredStyle} decoration-dashed`;
const changedStyle = "rounded-sm bg-accent text-accent-foreground";
const replacedStyle = "text-muted-foreground";

const announcedMarks = [
  {
    covers: (piece: SearchPromptSegment | undefined) =>
      piece?.addition === "inferred",
    key: "inferred",
    close: "marker.close",
    start: "marker.inferred",
  },
  {
    covers: (piece: SearchPromptSegment | undefined) =>
      piece?.addition === "role_brain",
    key: "roleBrain",
    close: "marker.close",
    start: "marker.roleBrain",
  },
  {
    covers: (piece: SearchPromptSegment | undefined) => piece?.changed === true,
    key: "changed",
    close: "marker.close",
    start: "marker.changed",
  },
] as const;

/**
 * What approving would start, said as the prompt the Member reads: whom the
 * search looks for, with the parts the agent added underlined solid and the
 * parts that came from the Role Brain dashed, and what it can cost. The search
 * lines sent to the provider are never drawn. Every mark is also said in words
 * for assistive technology, so no meaning rests on an underline or a colour.
 */
export function SourcingSearchProposalSummary({
  changes = [],
  expires = null,
  model,
  replaced = false,
}: Readonly<{
  /** Ranges of the prompt that differ from the Role's previous proposal. */
  changes?: readonly SearchPromptChange[];
  /** The time left to approve, drawn with the facts when there is some. */
  expires?: ReactNode;
  model: SourcingSearchProposalModel;
  /** A newer proposal took this one's place, so it is drawn quietly. */
  replaced?: boolean;
}>) {
  const t = useTranslations("Product.Chat.proposal.sourcingSearch");
  const { prompt } = model;
  const segments =
    prompt === null
      ? []
      : searchPromptSegments(
          prompt.text,
          prompt.additions,
          replaced ? [] : changes,
        );
  const marks = {
    changed: segments.some((segment) => segment.changed),
    inferred: segments.some((segment) => segment.addition === "inferred"),
    roleBrain: segments.some((segment) => segment.addition === "role_brain"),
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="type-body break-words text-muted-foreground">
        {t.rich("roleAt", {
          company: model.companyName,
          role: model.roleTitle,
          // The message wraps the Role's title in this tag.
          roleLink: (chunks) => (
            <ChatLink
              className="font-medium break-words text-primary"
              href={model.roleHref}
            >
              {chunks}
            </ChatLink>
          ),
        })}
      </p>
      <CompensationBudgetSummary policy={model.compensationPolicy} />
      {prompt === null ? null : (
        <p
          className={cn("type-reading break-words", replaced && replacedStyle)}
        >
          {segments.map((segment, index) => {
            // A mark that spans several pieces is announced once, where it
            // starts and where it ends, so a listener hears which words it
            // covers and no marker repeats mid-phrase.
            const marks = announcedMarks.map((mark) => ({
              ...mark,
              ends: mark.covers(segment) && !mark.covers(segments[index + 1]),
              starts: mark.covers(segment) && !mark.covers(segments[index - 1]),
            }));
            return (
              <span
                className={cn(
                  segment.addition === "inferred" && inferredStyle,
                  segment.addition === "role_brain" && roleBrainStyle,
                  segment.changed && changedStyle,
                )}
                key={index}
              >
                {marks.map((mark) =>
                  mark.starts ? (
                    <span className="sr-only" key={mark.key}>
                      {t(mark.start)}
                    </span>
                  ) : null,
                )}
                {segment.text}
                {[...marks].reverse().map((mark) =>
                  mark.ends ? (
                    <span className="sr-only" key={mark.key}>
                      {t(mark.close)}
                    </span>
                  ) : null,
                )}
              </span>
            );
          })}
        </p>
      )}
      {replaced ||
      !(marks.inferred || marks.roleBrain || marks.changed) ? null : (
        <ul
          aria-label={t("legend.label")}
          className="flex flex-wrap gap-x-4 gap-y-1 type-body text-muted-foreground"
        >
          {marks.inferred ? (
            <li>
              {t.rich("legend.inferred", {
                sample: (chunks) => (
                  <span className={inferredStyle}>{chunks}</span>
                ),
              })}
            </li>
          ) : null}
          {marks.roleBrain ? (
            <li>
              {t.rich("legend.roleBrain", {
                sample: (chunks) => (
                  <span className={roleBrainStyle}>{chunks}</span>
                ),
              })}
            </li>
          ) : null}
          {marks.changed ? (
            <li>
              {t.rich("legend.changed", {
                sample: (chunks) => (
                  <span className={changedStyle}>{chunks}</span>
                ),
              })}
            </li>
          ) : null}
        </ul>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 type-body text-muted-foreground">
        <li>{t("matches", { count: model.requestedMatchCount })}</li>
        <li>{t("spend", { cap: model.costCapUsd })}</li>
        {expires === null ? null : <li>{expires}</li>}
      </ul>
    </div>
  );
}
