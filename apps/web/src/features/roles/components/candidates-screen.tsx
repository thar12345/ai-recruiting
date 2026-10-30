import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export type CandidatesScreenProps = {
  /** The Role's pipeline: state chips and the paged table. */
  table: ReactNode;
  /** The live post-introduction section, composed by the page. */
  stagesSection?: ReactNode;
};

export function CandidatesScreen({
  stagesSection = null,
  table,
}: CandidatesScreenProps) {
  return (
    <section
      aria-labelledby="candidates-table-title"
      className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6"
    >
      {stagesSection}
      {table}
    </section>
  );
}

/** Holds the table's place, and its heading, while the pipeline loads. */
export function CandidatesTableSkeleton() {
  const t = useTranslations("Product.Role.candidates.table");

  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardTitle id="candidates-table-title">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {[0, 1, 2, 3].map((row) => (
          <Skeleton
            aria-hidden="true"
            className="h-10 w-full motion-reduce:animate-none"
            key={row}
          />
        ))}
      </CardContent>
    </Card>
  );
}
