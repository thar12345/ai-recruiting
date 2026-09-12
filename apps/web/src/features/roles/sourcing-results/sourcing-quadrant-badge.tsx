import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  CircleDashedIcon,
  TargetIcon,
  TrendingUpIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { SourcingResultsQuadrant } from "@/features/roles/sourcing-results/sourcing-results-state";

const quadrantIcons: Readonly<Record<SourcingResultsQuadrant, LucideIcon>> =
  Object.freeze({
    strong_fit_less_likely: TargetIcon,
    strong_fit_likely_to_move: TrendingUpIcon,
    unscored: CircleDashedIcon,
    weaker_fit_less_likely: ArrowDownRightIcon,
    weaker_fit_likely_to_move: ArrowUpRightIcon,
  });

const quadrantVariants = Object.freeze({
  strong_fit_less_likely: "info",
  strong_fit_likely_to_move: "success",
  unscored: "outline",
  weaker_fit_less_likely: "secondary",
  weaker_fit_likely_to_move: "warning",
} as const satisfies Record<SourcingResultsQuadrant, string>);

/** Every quadrant carries its text label and a distinct icon, never colour alone. */
export function SourcingQuadrantBadge({
  quadrant,
}: Readonly<{ quadrant: SourcingResultsQuadrant }>) {
  const t = useTranslations("Product.Role.sourcing.surface.quadrant");
  const Icon = quadrantIcons[quadrant];
  return (
    <Badge data-quadrant={quadrant} variant={quadrantVariants[quadrant]}>
      <Icon aria-hidden="true" data-icon="inline-start" />
      {t(`labels.${quadrant}`)}
    </Badge>
  );
}
