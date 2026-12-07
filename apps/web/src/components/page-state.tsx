import type { ReactNode } from "react";

type PageStateProps = {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  announceError?: boolean;
};

export function PageState({
  eyebrow,
  title,
  description,
  action,
  announceError = false,
}: PageStateProps) {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <section
        className="flex w-full max-w-md flex-col gap-6"
        role={announceError ? "alert" : undefined}
      >
        <div className="flex flex-col gap-2">
          {eyebrow ? (
            <p className="text-sm font-medium text-muted-foreground">
              {eyebrow}
            </p>
          ) : null}
          <h1 className="font-display type-display-title font-normal tracking-display-title text-balance">
            {title}
          </h1>
          {description ? (
            <p className="text-pretty text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action ? <div>{action}</div> : null}
      </section>
    </main>
  );
}
