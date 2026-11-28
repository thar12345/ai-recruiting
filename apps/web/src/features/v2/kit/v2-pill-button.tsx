"use client";

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/** Also the class set for a `Link` that should look like a pill button. */
export const v2PillVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full type-v2-body font-semibold whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent disabled:cursor-progress disabled:opacity-75 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-v2-accent text-v2-accent-foreground hover:bg-v2-accent-hover",
        secondary:
          "border border-v2-input bg-v2-surface text-v2-foreground hover:bg-v2-subtle",
        quiet:
          "text-v2-accent hover:bg-v2-accent-tint hover:text-v2-accent-hover",
      },
      size: {
        default: "min-h-11 px-5",
        compact: "min-h-9 px-4",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

export function V2PillButton({
  className,
  size,
  variant,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof v2PillVariants>) {
  return (
    <ButtonPrimitive
      data-slot="v2-pill-button"
      className={cn(v2PillVariants({ size, variant }), className)}
      {...props}
    />
  );
}
