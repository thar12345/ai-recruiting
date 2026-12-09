import type { ReactNode } from "react";

type PageHeaderProps = {
  action?: ReactNode;
  description?: ReactNode;
  /** Sits before the heading, outside it, so a control here never becomes part of the page title. */
  leading?: ReactNode;
  title: ReactNode;
};

export function PageHeader({
  action,
  description,
  leading,
  title,
}: PageHeaderProps) {
  const heading = (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h1 className="font-display type-page-title font-normal tracking-page-title">
        {title}
      </h1>
      {description ? (
        <p className="type-body text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
  return (
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 sm:px-6">
      {leading ? (
        <div className="flex min-w-0 items-center gap-3">
          {leading}
          {heading}
        </div>
      ) : (
        heading
      )}
      {action ? <div className="flex items-center gap-2">{action}</div> : null}
    </header>
  );
}
