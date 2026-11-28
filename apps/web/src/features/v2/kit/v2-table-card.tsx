import type { ComponentProps, ReactNode } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2Card } from "./v2-card";

/**
 * A database-style card: a header with the title, the row count and a
 * SQL-style query line, over a grid. The grid scrolls sideways inside a
 * labelled region that takes keyboard focus.
 */
export function V2TableCard({
  action,
  children,
  className,
  count,
  query,
  title,
}: Readonly<{
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  count: number;
  query?: string;
  title: string;
}>) {
  const t = useTranslations("V2.Kit.tableCard");

  return (
    <V2Card className={cn("min-w-0", className)}>
      <div className="flex flex-col gap-3 px-5 pt-4.5 pb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="type-v2-section-title">{title}</h2>
            <span className="type-v2-small text-v2-muted-foreground tabular-nums">
              {t("rows", { count })}
            </span>
          </div>
          {action}
        </div>
        {query === undefined ? null : (
          <code
            tabIndex={0}
            className="block overflow-x-auto rounded-[0.625rem] bg-v2-subtle px-3 py-2.5 font-mono type-v2-mono whitespace-nowrap text-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
          >
            {query}
          </code>
        )}
      </div>
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        {children}
      </div>
    </V2Card>
  );
}

export function V2Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <table
      className={cn("w-full border-collapse type-v2-body", className)}
      {...props}
    />
  );
}

export function V2TableHeader(props: ComponentProps<"thead">) {
  return <thead {...props} />;
}

export function V2TableBody(props: ComponentProps<"tbody">) {
  return <tbody {...props} />;
}

export function V2TableRow({ className, ...props }: ComponentProps<"tr">) {
  return (
    <tr className={cn("border-t border-v2-border", className)} {...props} />
  );
}

export function V2TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      scope="col"
      className={cn(
        "bg-v2-table-header px-3 py-3 text-left type-v2-label font-semibold tracking-table-heading whitespace-nowrap text-v2-muted-foreground uppercase first:pl-5 last:pr-5",
        className,
      )}
      {...props}
    />
  );
}

export function V2TableCell({ className, ...props }: ComponentProps<"td">) {
  return (
    <td
      className={cn("px-3 py-3.5 align-top first:pl-5 last:pr-5", className)}
      {...props}
    />
  );
}
