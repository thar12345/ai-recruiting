import type { ReactNode } from "react";

export type AutonomousSourcingMetricsHeadingLevel = 2 | 3 | 4;

/** A heading of the level the page's outline needs at this depth. */
export function AutonomousSourcingMetricsHeading({
  children,
  id,
  level,
}: Readonly<{
  children: ReactNode;
  id?: string;
  level: AutonomousSourcingMetricsHeadingLevel;
}>) {
  const className =
    level === 2
      ? "font-heading type-section-title font-semibold"
      : "font-heading type-card-title font-semibold";
  if (level === 2) {
    return (
      <h2 className={className} id={id}>
        {children}
      </h2>
    );
  }
  return level === 3 ? (
    <h3 className={className} id={id}>
      {children}
    </h3>
  ) : (
    <h4 className={className} id={id}>
      {children}
    </h4>
  );
}

/** One figure of a stat row: a label, its value and an optional caption. */
export function AutonomousSourcingMetricsStat({
  caption,
  children,
  label,
}: Readonly<{
  caption?: string | undefined;
  children: ReactNode;
  label: string;
}>) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="flex flex-col gap-0.5">{children}</dd>
      {caption === undefined ? null : (
        <dd className="type-caption text-muted-foreground">{caption}</dd>
      )}
    </div>
  );
}
