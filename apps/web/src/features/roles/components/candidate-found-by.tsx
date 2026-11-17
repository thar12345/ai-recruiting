"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import {
  foundByHref,
  type CandidateFoundByView,
} from "@/features/roles/role-candidates-view-model";

/**
 * The chat that found a candidate: a link to it by its title, or plain words
 * when no chat names the candidate (an import with no chat title, or a
 * candidacy no search found). `linkFoundBy` is false for a Member whose
 * Sourcing tab no longer lists chats, so the title is text and not a dead end.
 */
export function CandidateFoundBy({
  foundBy,
  linkFoundBy,
  roleId,
}: Readonly<{
  foundBy: CandidateFoundByView;
  linkFoundBy: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.candidates.foundBy");
  const threads = useTranslations("Product.Role.sourcing.threads");

  if (foundBy.kind === "none") return <>{t("none")}</>;
  if (foundBy.kind === "import") return <>{t("import")}</>;
  if (!linkFoundBy) return <>{foundBy.title ?? threads("untitled")}</>;
  return (
    <Link
      className="rounded-sm break-words text-foreground underline underline-offset-4 hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      href={foundByHref(roleId, foundBy.threadId)}
      prefetch={false}
    >
      {foundBy.title ?? threads("untitled")}
    </Link>
  );
}
