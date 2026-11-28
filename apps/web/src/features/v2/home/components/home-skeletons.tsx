import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2Card } from "../../kit/v2-card";

function Bar({ className }: Readonly<{ className: string }>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-md bg-v2-track motion-reduce:animate-none",
        className,
      )}
    />
  );
}

function Busy({ children }: Readonly<{ children: ReactNode }>) {
  const t = useTranslations("V2.Home.status");

  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      {children}
    </div>
  );
}

/** A count card whose figure is still loading; the label stays readable. */
export function CountCardSkeleton({ label }: Readonly<{ label: string }>) {
  return (
    <V2Card className="flex flex-col gap-1.5 p-5">
      <span className="font-medium text-v2-muted-foreground">{label}</span>
      <Busy>
        <div className="flex flex-col gap-2 pt-1">
          <Bar className="h-10 w-16" />
          <Bar className="h-4 w-40 max-w-full" />
          <Bar className="mt-2 h-5 w-32 max-w-full" />
        </div>
      </Busy>
    </V2Card>
  );
}

export function TableSkeleton() {
  return (
    <Busy>
      <div className="flex flex-col gap-4 border-t border-v2-border px-5 py-4">
        {[0, 1, 2].map((row) => (
          <Bar key={row} className="h-10 w-full" />
        ))}
      </div>
    </Busy>
  );
}

export function ListSkeleton() {
  return (
    <Busy>
      <div className="flex flex-col gap-4 border-t border-v2-border px-5 py-4">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Bar className="h-4 w-3/4" />
            <Bar className="h-3.5 w-full" />
          </div>
        ))}
      </div>
    </Busy>
  );
}
