import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";

/**
 * The kit's table card with a description line between the heading and the
 * query, which every Database table carries and the kit card has no slot for.
 */
export function ViewerCard({
  children,
  count,
  description,
  extra,
  query,
  title,
}: Readonly<{
  children: ReactNode;
  count: number;
  description: string;
  /** More context under the description, such as the People caveat. */
  extra?: ReactNode;
  query: string;
  title: string;
}>) {
  const t = useTranslations("V2.Kit.tableCard");
  const database = useTranslations("V2.Database");

  return (
    <V2Card className="min-w-0">
      <div className="flex flex-col gap-3 px-5 pt-4.5 pb-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="type-v2-section-title">{title}</h2>
          <span className="type-v2-small text-v2-muted-foreground tabular-nums">
            {t("rows", { count })}
          </span>
        </div>
        <p className="text-v2-muted-foreground">{description}</p>
        <code
          tabIndex={0}
          role="group"
          aria-label={database("queryLabel")}
          className="block overflow-x-auto rounded-[0.625rem] bg-v2-subtle px-3 py-2.5 font-mono type-v2-mono whitespace-nowrap text-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
        >
          {query}
        </code>
        {extra}
      </div>
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="overflow-x-auto border-t border-v2-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        {children}
      </div>
    </V2Card>
  );
}
