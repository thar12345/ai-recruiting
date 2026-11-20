"use client";

import { useRef, useState } from "react";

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
import { AutonomousSourcingExcludeDialog } from "./autonomous-sourcing-exclude-dialog";

/**
 * One company's actions. A removed company offers only Restore; any other offers
 * Pin to top or Unpin, Exclude from this Role when no exclusion covers it yet, and
 * Remove. Exclude opens a dialog for an optional reason. The trigger names its
 * company, so a screen reader hears which row a menu belongs to, and the menu
 * opens and chooses by keyboard.
 */
export function AutonomousSourcingCompanyRowMenu({
  company,
}: Readonly<{ company: AutonomousSourcingListedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies.menu");
  const { pending, submit } = useAutonomousSourcingCompanyEdits();
  const [excluding, setExcluding] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pinIntent = company.pinned ? "unpin" : "pin";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={t("label", { company: company.name })}
              disabled={pending}
              ref={triggerRef}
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
              {company.excludedBy === null ? (
                <DropdownMenuItem onClick={() => setExcluding(true)}>
                  {t("exclude")}
                </DropdownMenuItem>
              ) : null}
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
      {excluding ? (
        <AutonomousSourcingExcludeDialog
          company={company}
          finalFocus={triggerRef}
          onClose={() => setExcluding(false)}
        />
      ) : null}
    </>
  );
}
