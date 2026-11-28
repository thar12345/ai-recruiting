import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import type {
  OutreachTemplate,
  OutreachTemplateStatus,
} from "../../sample-data/outreach";
import { sampleCompanies, sampleRoles } from "../../sample-data/shared";

const statusTextClassNames = {
  awaiting: "text-v2-warning-foreground",
  approved: "text-v2-accent",
  changesRequested: "text-v2-track-foreground",
} as const;

const selectedClassName = "border-v2-accent bg-v2-subtle";
const unselectedClassName = "border-v2-border bg-v2-surface";

export function roleDetails(template: OutreachTemplate) {
  const role = sampleRoles.find((candidate) => candidate.id === template.id);
  const company = sampleCompanies.find(
    (candidate) => candidate.id === role?.companyId,
  );

  return { roleTitle: role?.title ?? "", companyName: company?.name ?? "" };
}

/** One button per role's template, each with the status it is in now. */
export function TemplatePicker({
  onSelect,
  selectedId,
  statusOf,
  templates,
}: Readonly<{
  onSelect: (id: OutreachTemplate["id"]) => void;
  selectedId: OutreachTemplate["id"] | null;
  statusOf: (template: OutreachTemplate) => OutreachTemplateStatus;
  templates: readonly OutreachTemplate[];
}>) {
  const t = useTranslations("V2.Outreach");

  return (
    <div
      role="group"
      aria-label={t("picker.label")}
      className="flex flex-wrap gap-2"
    >
      {templates.map((template) => {
        const { roleTitle, companyName } = roleDetails(template);
        const status = statusOf(template);
        const selected = template.id === selectedId;

        return (
          <button
            key={template.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(template.id)}
            className={cn(
              "flex min-h-14 cursor-pointer flex-col items-start gap-0.5 rounded-[0.875rem] border px-4 py-2 text-left text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
              selected ? selectedClassName : unselectedClassName,
            )}
          >
            <span className="font-semibold">
              {t("picker.option", { role: roleTitle, company: companyName })}
            </span>
            <span
              className={cn(
                "type-v2-small font-semibold",
                statusTextClassNames[status],
              )}
            >
              {t(`status.${status}`)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
