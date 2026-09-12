import { CheckIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { candidateResultsSorts } from "@provena/contracts/browser";

import { buttonVariants } from "@/components/ui/button";
import type { SourcingResultsSort } from "@/features/roles/sourcing-results/sourcing-results-state";

const activeLinkPresentation = Object.freeze({
  ariaCurrent: "page",
  variant: "secondary",
} as const);
const inactiveLinkPresentation = Object.freeze({
  ariaCurrent: undefined,
  variant: "outline",
} as const);

/** Sort links always return to the first page of the exact selected Run. */
export function sourcingResultsSortHref(
  roleId: string,
  runId: string,
  sort: SourcingResultsSort,
): Route {
  return `/roles/${roleId}/sourcing?runId=${runId}&resultsPage=1&resultsSort=${sort}` as Route;
}

export function SourcingResultsSortNav({
  roleId,
  runId,
  sort,
}: Readonly<{ roleId: string; runId: string; sort: SourcingResultsSort }>) {
  const t = useTranslations("Product.Role.sourcing.surface.sort");
  return (
    <nav
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-2"
      data-slot="sourcing-results-sort"
    >
      <span aria-hidden="true" className="type-label text-muted-foreground">
        {t("prefix")}
      </span>
      {candidateResultsSorts.map((option) => {
        const active = option === sort;
        const presentation = active
          ? activeLinkPresentation
          : inactiveLinkPresentation;
        return (
          <Link
            aria-current={presentation.ariaCurrent}
            className={buttonVariants({
              size: "sm",
              variant: presentation.variant,
            })}
            href={sourcingResultsSortHref(roleId, runId, option)}
            key={option}
          >
            {active ? <CheckIcon aria-hidden="true" /> : null}
            {t(`options.${option}`)}
          </Link>
        );
      })}
    </nav>
  );
}
