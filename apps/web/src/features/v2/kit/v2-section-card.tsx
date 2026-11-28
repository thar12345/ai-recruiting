import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { V2Card } from "./v2-card";

/** A card with a serif heading and an optional action, over its content. */
export function V2SectionCard({
  action,
  children,
  className,
  headingLevel = 2,
  title,
}: Readonly<{
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
  title: string;
}>) {
  const headingId = useId();
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <V2Card
      className={cn("min-w-0", className)}
      role="region"
      aria-labelledby={headingId}
    >
      <div className="flex items-baseline justify-between gap-3 px-5 pt-4.5 pb-3">
        <Heading id={headingId} className="type-v2-section-title">
          {title}
        </Heading>
        {action}
      </div>
      {children}
    </V2Card>
  );
}
