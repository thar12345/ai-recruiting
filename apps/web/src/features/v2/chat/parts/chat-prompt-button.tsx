import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { v2PillVariants } from "../../kit/v2-pill-button";
import type { V2ChatPartActions } from "./actions";

/**
 * A button that asks the chat something. While a turn is in flight it stays
 * focusable but does nothing, so keyboard focus is never dropped.
 */
export function V2ChatPromptButton({
  actions,
  children,
  className,
  prompt,
}: Readonly<{
  actions: V2ChatPartActions;
  children: ReactNode;
  className?: string;
  prompt: string;
}>) {
  return (
    <button
      type="button"
      aria-disabled={actions.busy ? true : undefined}
      onClick={() => {
        if (!actions.busy) actions.sendPrompt(prompt);
      }}
      className={cn(
        v2PillVariants({ variant: "secondary", size: "compact" }),
        "max-w-full min-w-0 text-start whitespace-normal aria-disabled:cursor-progress aria-disabled:opacity-75",
        className,
      )}
    >
      {children}
    </button>
  );
}
