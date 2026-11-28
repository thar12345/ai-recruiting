import { cn } from "@/lib/utils";

/** What to show when a list has nothing in it, and what to do next. */
export function V2EmptyState({
  className,
  description,
  title,
}: Readonly<{
  className?: string;
  description?: string;
  title: string;
}>) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-1 rounded-[1rem] border border-dashed border-v2-input bg-v2-table-header px-6 py-12 text-center",
        className,
      )}
    >
      <p className="type-v2-section-title">{title}</p>
      {description === undefined ? null : (
        <p className="text-v2-muted-foreground">{description}</p>
      )}
    </div>
  );
}
