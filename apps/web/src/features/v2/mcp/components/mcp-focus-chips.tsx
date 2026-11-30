"use client";

import { useTranslations } from "next-intl";

import { V2FocusChip } from "@/features/v2/kit/v2-focus-chips";
import { cn } from "@/lib/utils";
import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
} from "../../sample-data/shared";
import type { McpConnector } from "../../sample-data/mcp";
import type { McpFocus } from "../mcp-focus";
import { ConnectorStatusDot } from "./connector-status-tag";

function CompanyChip({
  name,
  onSelect,
  pressed,
  status,
}: Readonly<{
  name: string;
  onSelect: () => void;
  pressed: boolean;
  status: McpConnector["status"];
}>) {
  const t = useTranslations("V2.Mcp");
  const dotClassName = cn(pressed && "ring-2 ring-v2-accent-foreground");

  return (
    <V2FocusChip
      label={t("focus.statusLabel", { name, status })}
      pressed={pressed}
      onClick={onSelect}
    >
      <span className="inline-flex items-center gap-2">
        <ConnectorStatusDot status={status} className={dotClassName} />
        {name}
      </span>
    </V2FocusChip>
  );
}

/**
 * Company, then role. Every company chip carries a dot for its connector;
 * the status is also in the chip's accessible name, so colour is never alone.
 * The role row starts with "Company only" and takes no "All" option.
 */
export function McpFocusChips({
  onValueChange,
  statusOf,
  value,
}: Readonly<{
  onValueChange: (value: McpFocus) => void;
  statusOf: (companyId: SampleCompanyId) => McpConnector["status"];
  value: McpFocus;
}>) {
  const t = useTranslations("V2.Mcp");
  const kit = useTranslations("V2.Kit.focusChips");
  const roles = sampleRoles.filter(
    (role) => role.companyId === value.companyId,
  );

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="group"
        aria-label={kit("company")}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="w-19 font-medium text-v2-muted-foreground">
          {kit("company")}
        </span>
        {sampleCompanies.map((company) => (
          <CompanyChip
            key={company.id}
            name={company.name}
            onSelect={() =>
              onValueChange({ companyId: company.id, roleId: null })
            }
            pressed={value.companyId === company.id}
            status={statusOf(company.id)}
          />
        ))}
      </div>
      <div
        role="group"
        aria-label={kit("role")}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="w-19 font-medium text-v2-muted-foreground">
          {kit("role")}
        </span>
        {roles.length === 0 ? (
          <span className="text-v2-muted-foreground">{kit("noRoles")}</span>
        ) : (
          <>
            <V2FocusChip
              pressed={value.roleId === null}
              onClick={() =>
                onValueChange({ companyId: value.companyId, roleId: null })
              }
            >
              {t("focus.companyOnly")}
            </V2FocusChip>
            {roles.map((role) => (
              <V2FocusChip
                key={role.id}
                pressed={value.roleId === role.id}
                onClick={() =>
                  onValueChange({ companyId: role.companyId, roleId: role.id })
                }
              >
                {role.title}
              </V2FocusChip>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
