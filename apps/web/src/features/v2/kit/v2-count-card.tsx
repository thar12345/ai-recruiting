import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { V2Card } from "./v2-card";

/** A count the CPL needs to act on, with a line of detail and a link onward. */
export function V2CountCard({
  action,
  className,
  detail,
  label,
  value,
}: Readonly<{
  action?: ReactNode;
  className?: string;
  detail?: string;
  label: string;
  value: number | string;
}>) {
  return (
    <V2Card className={cn("flex flex-col gap-1.5 p-5", className)}>
      <span className="font-medium text-v2-muted-foreground">{label}</span>
      <span className="type-v2-figure">{value}</span>
      {detail === undefined ? null : (
        <span className="type-v2-small text-v2-muted-foreground">{detail}</span>
      )}
      {action === undefined ? null : <div className="mt-2">{action}</div>}
    </V2Card>
  );
}
