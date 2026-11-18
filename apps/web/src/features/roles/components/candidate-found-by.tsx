"use client";

import { useTranslations } from "next-intl";

import type { CandidateFoundByView } from "@/features/roles/role-candidates-view-model";

/**
 * The chat that found a candidate, by its title, or plain words when no chat
 * names the candidate (an import with no chat title, or a candidacy no search
 * found). The chat is not linked: a chat is opened from the Chat page, and the
 * title says which one found the person.
 */
export function CandidateFoundBy({
  foundBy,
}: Readonly<{ foundBy: CandidateFoundByView }>) {
  const t = useTranslations("Product.Role.candidates.foundBy");
  const threads = useTranslations("Product.Role.sourcing.threads");

  if (foundBy.kind === "none") return <>{t("none")}</>;
  if (foundBy.kind === "import") return <>{t("import")}</>;
  return <>{foundBy.title ?? threads("untitled")}</>;
}
