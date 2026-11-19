"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The pages of one Role's autonomous sourcing. Companies is the only page so far. */
export function AutonomousSourcingRoleNav({
  roleId,
}: Readonly<{ roleId: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.nav");
  const pathname = usePathname();
  const href = `/beta/autonomous-sourcing/${roleId}/companies`;
  const isCurrent = pathname === href;

  return (
    <nav
      aria-label={t("label")}
      className="flex min-w-0 items-center gap-1 overflow-x-auto border-b bg-card px-4 sm:px-6"
    >
      <Link
        aria-current={isCurrent ? "page" : undefined}
        className={cn(
          buttonVariants({ variant: "ghost" }),
          "rounded-none border-x-0 border-t-0 border-b-2 border-transparent",
          { "border-primary": isCurrent },
        )}
        href={href as Route}
      >
        {t("companies")}
      </Link>
    </nav>
  );
}
