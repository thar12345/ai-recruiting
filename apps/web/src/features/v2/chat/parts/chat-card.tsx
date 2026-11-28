import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

import { V2Card } from "../../kit/v2-card";

/**
 * The card every part sits in. `V2Card` is 1rem round; chat cards are
 * `rounded-xl` (14px), and that lives here so no renderer repeats it.
 */
export function V2ChatCard({
  className,
  ...props
}: ComponentProps<typeof V2Card>) {
  return (
    <V2Card
      className={cn("flex min-w-0 flex-col gap-3 rounded-xl p-4", className)}
      {...props}
    />
  );
}

/** A part's title. Parts are `h3`: the screen owns `h1` and `h2`. */
export function V2ChatCardHeading({
  children,
  className,
  id,
}: Readonly<{ children: ReactNode; className?: string; id?: string }>) {
  return (
    <h3
      id={id}
      className={cn("type-v2-body font-semibold text-v2-foreground", className)}
    >
      {children}
    </h3>
  );
}
