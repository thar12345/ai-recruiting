import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The screen's one `h1`, with its primary actions beside it. */
export function V2PageHeader({
  actions,
  className,
  title,
}: Readonly<{
  actions?: ReactNode;
  className?: string;
  title: string;
}>) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-center justify-between gap-4",
        className,
      )}
    >
      <h1 className="type-v2-page-title tracking-page-title">{title}</h1>
      {actions === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
