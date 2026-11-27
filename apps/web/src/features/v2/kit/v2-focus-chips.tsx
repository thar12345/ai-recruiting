"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import {
  sampleCompanies,
  sampleRoles,
  type SampleCompany,
  type SampleCompanyId,
  type SampleRole,
  type SampleRoleId,
} from "../sample-data/shared";

export type V2Focus = {
  companyId: SampleCompanyId | null;
  roleId: SampleRoleId | null;
};

/** Keeps the items inside the chosen company and role; no focus keeps all. */
export function filterByFocus<
  T extends { companyId: SampleCompanyId; roleId?: SampleRoleId | undefined },
>(items: readonly T[], focus: V2Focus): readonly T[] {
  return items.filter(
    (item) =>
      (focus.companyId === null || item.companyId === focus.companyId) &&
      (focus.roleId === null || item.roleId === focus.roleId),
  );
}

function Chip({
  children,
  onClick,
  pressed,
}: Readonly<{
  children: string;
  onClick: () => void;
  pressed: boolean;
}>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "min-h-10 cursor-pointer rounded-full border px-3.5 type-v2-body font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
        pressed
          ? "border-transparent bg-v2-accent text-v2-accent-foreground"
          : "border-v2-input bg-v2-surface text-v2-foreground hover:bg-v2-subtle",
      )}
    >
      {children}
    </button>
  );
}

/** Company, then role: two rows of chips, each starting with "All". */
export function V2FocusChips({
  companies = sampleCompanies,
  onValueChange,
  roles = sampleRoles,
  value,
}: Readonly<{
  companies?: readonly SampleCompany[];
  onValueChange: (value: V2Focus) => void;
  roles?: readonly SampleRole[];
  value: V2Focus;
}>) {
  const t = useTranslations("V2.Kit.focusChips");
  const visibleRoles = roles.filter(
    (role) => value.companyId === null || role.companyId === value.companyId,
  );

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="group"
        aria-label={t("company")}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="w-19 font-medium text-v2-muted-foreground">
          {t("company")}
        </span>
        <Chip
          pressed={value.companyId === null}
          onClick={() => onValueChange({ companyId: null, roleId: null })}
        >
          {t("allCompanies")}
        </Chip>
        {companies.map((company) => (
          <Chip
            key={company.id}
            pressed={value.companyId === company.id}
            onClick={() =>
              onValueChange({ companyId: company.id, roleId: null })
            }
          >
            {company.name}
          </Chip>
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
        {visibleRoles.length === 0 ? (
          <span className="text-v2-muted-foreground">{t("noRoles")}</span>
        ) : (
          <>
            <Chip
              pressed={value.roleId === null}
              onClick={() =>
                onValueChange({ companyId: value.companyId, roleId: null })
              }
            >
              {t("allRoles")}
            </Chip>
            {visibleRoles.map((role) => (
              <Chip
                key={role.id}
                pressed={value.roleId === role.id}
                onClick={() =>
                  onValueChange({ companyId: role.companyId, roleId: role.id })
                }
              >
                {role.title}
              </Chip>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
