import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const v2TagVariants = cva(
  "inline-flex items-center rounded-full border border-transparent px-2.5 py-0.5 type-v2-label font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        positive: "bg-v2-accent-tint text-v2-accent",
        neutral: "bg-v2-track text-v2-track-foreground",
        warning: "bg-v2-warning-tint text-v2-warning-foreground",
        outline: "border-v2-input text-v2-foreground",
        strong: "bg-v2-accent text-v2-accent-foreground",
      },
    },
  },
);

/** A status word on a coloured pill. The meaning is always in the text. */
export function V2Tag({
  children,
  className,
  tone,
}: Readonly<
  Required<VariantProps<typeof v2TagVariants>> & {
    children: ReactNode;
    className?: string;
  }
>) {
  return (
    <span data-slot="v2-tag" className={cn(v2TagVariants({ tone }), className)}>
      {children}
    </span>
  );
}
