import type { ComponentProps } from "react";
import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * A link to a Provena page from inside a message, with a visible focus ring.
 * It stands alone on its line, so it keeps the 24 px minimum target height of
 * WCAG 2.5.8 that a bare inline link of caption or body text would fall short of.
 */
export function ChatLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn(
        "inline-flex min-h-6 items-center rounded-sm underline-offset-2 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        className,
      )}
      {...props}
    />
  );
}
