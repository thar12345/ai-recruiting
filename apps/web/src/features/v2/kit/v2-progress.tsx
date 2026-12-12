"use client";

import { Progress } from "@base-ui/react/progress";

import { cn } from "@/lib/utils";

/** A thin bar. The caption beside it ("14 of 20") belongs to the screen. */
export function V2Progress({
  className,
  label,
  max,
  tone = "accent",
  value,
}: Readonly<{
  className?: string;
  label: string;
  max: number;
  tone?: "accent" | "muted";
  value: number;
}>) {
  return (
    <Progress.Root
      aria-label={label}
      value={value}
      max={max}
      className={className}
    >
      <Progress.Track className="h-1.5 overflow-hidden rounded-full bg-v2-track">
        <Progress.Indicator
          className={cn(
            "h-full rounded-full",
            tone === "accent" ? "bg-v2-accent" : "bg-v2-muted-foreground",
          )}
        />
      </Progress.Track>
    </Progress.Root>
  );
}
