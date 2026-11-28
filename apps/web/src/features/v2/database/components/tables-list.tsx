import { useTranslations } from "next-intl";

import {
  databaseTableNames,
  databaseViews,
  type DatabaseView,
} from "../database-queries";

/** The four tables, each a button with its row count and table name. */
export function TablesList({
  counts,
  onSelect,
  value,
}: Readonly<{
  counts: Readonly<Record<DatabaseView, number>>;
  onSelect: (view: DatabaseView) => void;
  value: DatabaseView;
}>) {
  const t = useTranslations("V2.Database.tables");

  return (
    <nav
      aria-label={t("label")}
      className="flex min-w-0 flex-col gap-0.5 self-start rounded-[1rem] border border-v2-border bg-v2-surface p-2"
    >
      <span
        aria-hidden="true"
        className="px-2.5 pt-2 pb-1.5 type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase"
      >
        {t("label")}
      </span>
      {databaseViews.map((view) => (
        <button
          key={view}
          type="button"
          aria-pressed={view === value}
          onClick={() => onSelect(view)}
          className="flex min-h-12 w-full cursor-pointer flex-col gap-px rounded-[0.625rem] px-2.5 py-2 text-left font-medium hover:bg-v2-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent aria-pressed:bg-v2-accent-tint aria-pressed:font-semibold aria-pressed:text-v2-accent"
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span>{t(view)}</span>
            <span className="type-v2-small font-normal text-v2-muted-foreground tabular-nums">
              {counts[view]}
            </span>
          </span>
          <span className="font-mono type-v2-small font-normal text-v2-muted-foreground">
            {databaseTableNames[view]}
          </span>
        </button>
      ))}
    </nav>
  );
}
