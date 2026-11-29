"use client";

import { useTranslations } from "next-intl";
import type { Ref } from "react";

import { V2FocusChip } from "@/features/v2/kit/v2-focus-chips";

import type { SampleCompany, SampleCompanyId } from "../../sample-data/shared";

export type ClientsRoleChip = Readonly<{ key: string; title: string }>;

/**
 * Company, then role: two rows of chips, each starting with "All". With All
 * companies the Role row has only "All roles", and a company with no active or
 * draft roles says so instead. `companyRowRef` lets the screen move focus to
 * the pressed company chip when a card name changed the company.
 */
export function ClientsFocusRows({
  companies,
  companyId,
  companyRowRef,
  onFocusChange,
  roleChips,
  roleKey,
}: Readonly<{
  companies: readonly SampleCompany[];
  companyId: SampleCompanyId | null;
  companyRowRef: Ref<HTMLDivElement>;
  onFocusChange: (focus: {
    companyId: SampleCompanyId | null;
    roleKey: string | null;
  }) => void;
  roleChips: readonly ClientsRoleChip[];
  roleKey: string | null;
}>) {
  const t = useTranslations("V2.Kit.focusChips");
  const noRoles = companyId !== null && roleChips.length === 0;

  return (
    <div className="flex flex-col gap-2.5">
      <div
        ref={companyRowRef}
        role="group"
        aria-label={t("company")}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="w-19 font-medium text-v2-muted-foreground">
          {t("company")}
        </span>
        <V2FocusChip
          pressed={companyId === null}
          onClick={() => onFocusChange({ companyId: null, roleKey: null })}
        >
          {t("allCompanies")}
        </V2FocusChip>
        {companies.map((company) => (
          <V2FocusChip
            key={company.id}
            pressed={companyId === company.id}
            onClick={() =>
              onFocusChange({ companyId: company.id, roleKey: null })
            }
          >
            {company.name}
          </V2FocusChip>
        ))}
      </div>
      <div
        role="group"
        aria-label={t("role")}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="w-19 font-medium text-v2-muted-foreground">
          {t("role")}
        </span>
        {noRoles ? (
          <span className="text-v2-muted-foreground">{t("noRoles")}</span>
        ) : (
          <>
            <V2FocusChip
              pressed={roleKey === null}
              onClick={() => onFocusChange({ companyId, roleKey: null })}
            >
              {t("allRoles")}
            </V2FocusChip>
            {roleChips.map((chip) => (
              <V2FocusChip
                key={chip.key}
                pressed={roleKey === chip.key}
                onClick={() => onFocusChange({ companyId, roleKey: chip.key })}
              >
                {chip.title}
              </V2FocusChip>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
