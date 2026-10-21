import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

/** The tier and score of a candidacy, or "Not scored". The tier is always in
 * the label, so the badge colour never carries it alone. */
export function CandidateTierBadge({
  score,
  tier,
}: Readonly<{ score: number | null; tier: 1 | 2 | 3 | null }>) {
  const t = useTranslations("Product.Role.candidates");

  if (tier === null) {
    return <Badge variant="secondary">{t("table.notScored")}</Badge>;
  }
  return (
    <Badge variant={tier === 1 ? "info" : "secondary"}>
      {score === null
        ? t("tierOnly", { tier })
        : t("tierScore", { score, tier })}
    </Badge>
  );
}
