"use client";

import { useTranslations } from "next-intl";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { CompanyFocusPicker } from "@/features/chat/components/company-focus-picker";
import {
  nextFocus,
  rolesForCompany,
} from "@/features/chat/chat-shell-view-model";

export type ChatFocusValue = Readonly<{
  companyId: string | null;
  roleId: string | null;
}>;

/** A value no Company or Role id can take, for the "any" entry. */
const any = "any";

/**
 * The Company and Role a chat is about. The Company is searched on the server
 * as the Member types; the Role is picked from the Roles the page loaded.
 * Picking a Company limits the Roles to its own, and picking a Role names its
 * Company. "Any" clears either one.
 */
export function FocusPickers({
  disabled = false,
  onChange,
  options,
  value,
}: Readonly<{
  disabled?: boolean;
  onChange: (next: ChatFocusValue) => void;
  options: ChatFocusOptions;
  value: ChatFocusValue;
}>) {
  const t = useTranslations("Product.Chat.shell.focus");
  const roleItems = [
    { label: t("anyRole"), value: any },
    ...rolesForCompany(options, value.companyId).map((role) => ({
      label:
        value.companyId === null
          ? t("roleWithCompany", {
              company: role.companyName,
              role: role.title,
            })
          : role.title,
      value: role.roleId,
    })),
  ];

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2"
      role="group"
      aria-label={t("groupLabel")}
    >
      <CompanyFocusPicker
        companyId={value.companyId}
        disabled={disabled}
        onChange={(companyId) =>
          onChange(nextFocus(options, value, { companyId }))
        }
        options={options}
      />
      <Select
        disabled={disabled}
        items={roleItems}
        value={value.roleId ?? any}
        onValueChange={(next) =>
          onChange(
            nextFocus(options, value, { roleId: next === any ? null : next }),
          )
        }
      >
        <SelectTrigger
          aria-label={t("role")}
          className="max-w-full min-w-0 rounded-md"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {roleItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}
