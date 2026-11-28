import { Check } from "lucide-react";
import { useId } from "react";

import { cn } from "@/lib/utils";

/**
 * One answer to a clarifying question. It stays focusable while unavailable
 * (`aria-disabled`, not `disabled`), so keyboard focus is never dropped. The
 * chosen option carries a check as well as the accent border, so the choice
 * never rests on colour alone.
 */
export function ClarifyingQuestionOption({
  chosen,
  label,
  onChoose,
  sub,
  unavailable,
}: Readonly<{
  chosen: boolean;
  label: string;
  onChoose: () => void;
  sub: string | undefined;
  unavailable: boolean;
}>) {
  const labelId = useId();
  const subId = useId();

  return (
    <button
      type="button"
      aria-labelledby={labelId}
      aria-describedby={sub === undefined ? undefined : subId}
      aria-pressed={chosen}
      aria-disabled={unavailable ? true : undefined}
      data-passed-over={unavailable && !chosen ? "" : undefined}
      onClick={onChoose}
      className={cn(
        "group flex min-h-12 w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-lg border-2 border-v2-input bg-v2-surface px-4 py-3 text-start break-words whitespace-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
        "not-aria-disabled:hover:bg-v2-subtle aria-disabled:cursor-default aria-pressed:border-v2-accent aria-pressed:bg-v2-accent-tint",
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span
          id={labelId}
          className="type-v2-body font-semibold text-v2-foreground group-data-passed-over:text-v2-muted-foreground"
        >
          {label}
        </span>
        {sub === undefined ? null : (
          <span id={subId} className="type-v2-small text-v2-muted-foreground">
            {sub}
          </span>
        )}
      </span>
      {chosen ? (
        <Check aria-hidden className="size-4 shrink-0 text-v2-accent" />
      ) : null}
    </button>
  );
}
