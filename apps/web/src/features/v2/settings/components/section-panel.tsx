import type { ReactNode } from "react";

import { V2SectionCard } from "@/features/v2/kit/v2-section-card";

/** A section card with the one-line description under its heading. */
export function SectionPanel({
  children,
  description,
  title,
}: Readonly<{ children: ReactNode; description?: string; title: string }>) {
  return (
    <V2SectionCard title={title}>
      {description === undefined ? null : (
        <p className="-mt-1 px-5 pb-4 text-v2-muted-foreground">
          {description}
        </p>
      )}
      {children}
    </V2SectionCard>
  );
}
