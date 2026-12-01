"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const pages = [
  "review",
  "companies",
  "searches",
  "learnings",
  "activity",
  "metrics",
] as const;

/**
 * The pages of one Role's autonomous sourcing: its review queue, its companies, their searches, its
 * learnings, what it cost and how well its review works. A Role in the Role personas mode runs its
 * searches elsewhere, so its tabs leave Searches out; the page stays reachable by its address as history.
 */
export function AutonomousSourcingRoleNav({
  roleId,
  withoutSearches = false,
}: Readonly<{ roleId: string; withoutSearches?: boolean }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.nav");
  const pathname = usePathname();

  const links = pages
    .filter((page) => !(withoutSearches && page === "searches"))
    .map((page) => {
      const href = `/beta/autonomous-sourcing/${roleId}/${page}`;
      const isCurrent = pathname === href;
      return (
        <Link
          aria-current={isCurrent ? "page" : undefined}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "rounded-none border-x-0 border-t-0 border-b-2 border-transparent",
            { "border-primary": isCurrent },
          )}
          href={href as Route}
          key={page}
        >
          {t(page)}
        </Link>
      );
    });

  return (
    <nav
      aria-label={t("label")}
      className="flex min-w-0 items-center gap-1 overflow-x-auto border-b bg-card px-4 sm:px-6"
    >
      {links}
    </nav>
  );
}
