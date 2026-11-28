import Link from "next/link";
import { useId } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { ResultListData } from "./schema";

const rowPill = v2PillVariants({
  variant: "secondary",
  size: "compact",
  className: "shrink-0",
});

export function ResultListPart({
  actions,
  data,
}: V2ChatPartProps<ResultListData>) {
  const t = useTranslations("V2.Chat.parts.resultList");
  const id = useId();
  const headingId = `${id}-heading`;
  const hasTitle = data.title !== undefined;
  const listName = data.items.every((item) => item.ask !== undefined)
    ? t("suggestedLabel")
    : t("label");

  return (
    <V2ChatCard className="gap-0 p-0">
      {hasTitle ? (
        <V2ChatCardHeading
          id={headingId}
          className="border-b border-v2-border px-4 py-3"
        >
          {data.title}
        </V2ChatCardHeading>
      ) : null}
      <ul
        aria-labelledby={hasTitle ? headingId : undefined}
        aria-label={hasTitle ? undefined : listName}
      >
        {data.items.map((item, index) => {
          const titleId = `${id}-${index}`;

          return (
            <li
              key={`${index}-${item.title}`}
              className="flex items-center gap-3 border-t border-v2-border px-4 py-3 first:border-t-0"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 break-words">
                <span id={titleId} className="type-v2-body font-semibold">
                  {item.title}
                </span>
                {item.sub === undefined ? null : (
                  <p className="type-v2-small text-v2-muted-foreground">
                    {item.sub}
                  </p>
                )}
              </div>
              {item.target === undefined ? null : (
                <Link
                  href={actions.linkTo(item.target)}
                  aria-describedby={titleId}
                  className={rowPill}
                >
                  {t("open")}
                </Link>
              )}
              {item.ask === undefined ? null : (
                <AskButton
                  actions={actions}
                  prompt={item.ask}
                  describedBy={titleId}
                  label={t("ask")}
                />
              )}
            </li>
          );
        })}
      </ul>
    </V2ChatCard>
  );
}

/**
 * Like the shared prompt button, plus the row title as its description. While
 * a turn is in flight it stays focusable but does nothing.
 */
function AskButton({
  actions,
  describedBy,
  label,
  prompt,
}: Readonly<{
  actions: V2ChatPartProps<ResultListData>["actions"];
  describedBy: string;
  label: string;
  prompt: string;
}>) {
  return (
    <button
      type="button"
      aria-describedby={describedBy}
      aria-disabled={actions.busy ? true : undefined}
      onClick={() => {
        if (!actions.busy) actions.sendPrompt(prompt);
      }}
      className={cn(
        rowPill,
        "aria-disabled:cursor-progress aria-disabled:opacity-75",
      )}
    >
      {label}
    </button>
  );
}
