import type { ReactNode } from "react";

type PageHeaderProps = {
  action?: ReactNode;
  description?: ReactNode;
  title: ReactNode;
};

export function PageHeader({ action, description, title }: PageHeaderProps) {
  return (
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 sm:px-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 className="font-heading type-page-title font-bold tracking-page-title">
          {title}
        </h1>
        {description ? (
          <p className="type-body text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="flex items-center gap-2">{action}</div> : null}
    </header>
  );
}
