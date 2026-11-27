import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** A white card with a 1px border. `dashed` marks a record still being set up. */
export function V2Card({
  className,
  dashed = false,
  ...props
}: ComponentProps<"div"> & { dashed?: boolean }) {
  return (
    <div
      data-slot="v2-card"
      className={cn(
        "rounded-[1rem] border",
        dashed
          ? "border-dashed border-v2-input bg-v2-table-header"
          : "border-v2-border bg-v2-surface",
        className,
      )}
      {...props}
    />
  );
}
