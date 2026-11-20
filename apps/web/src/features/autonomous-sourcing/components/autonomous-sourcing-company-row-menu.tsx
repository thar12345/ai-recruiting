"use client";

import { EllipsisIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";

import { useAutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";

/**
 * One company's actions. A removed company offers only Restore; any other offers
 * Pin to top or Unpin, and Remove. The trigger names its company, so a screen
 * reader hears which row a menu belongs to, and the menu opens and chooses by
 * keyboard.
 */
export function AutonomousSourcingCompanyRowMenu({
  company,
}: Readonly<{ company: AutonomousSourcingListedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.menu");
  const { pending, submit } = useAutonomousSourcingCompanyEdits();
  const pinIntent = company.pinned ? "unpin" : "pin";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={t("label", { company: company.name })}
            disabled={pending}
            size="icon"
            type="button"
            variant="ghost"
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        landmarkLabel={t("label", { company: company.name })}
      >
        {company.removed ? (
          <DropdownMenuItem onClick={() => submit(company, "restore")}>
            {t("restore")}
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onClick={() => submit(company, pinIntent)}>
              {company.pinned ? t("unpin") : t("pin")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => submit(company, "remove")}
              variant="destructive"
            >
              {t("remove")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
