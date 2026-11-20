"use client";

import { useTranslations } from "next-intl";

import type { CandidacyOrigin } from "@provena/domain";

import { Badge } from "@/components/ui/badge";

/**
 * The tag for a candidacy the autonomous sourcing engine opened, on every
 * screen that lists candidacies. The default origin has no tag. The words carry
 * the meaning, not the colour, and the badge wraps so it fits a phone width.
 */
export function CandidacyOriginBadge({
  origin,
}: Readonly<{ origin: CandidacyOrigin }>) {
  const t = useTranslations("Product.Role.candidates.origin");

  if (origin === "sourcing") return null;
  return (
    <Badge
      variant="outline"
      className="h-auto max-w-full break-words whitespace-normal"
    >
      {t("autonomousSourcing")}
    </Badge>
  );
}
