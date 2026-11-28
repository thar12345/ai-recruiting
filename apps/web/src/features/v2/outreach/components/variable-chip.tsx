import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import type { OutreachVariable } from "../../sample-data/outreach";

/** A template placeholder shown inline in the text; the name carries the meaning. */
export function VariableChip({
  variable,
}: Readonly<{ variable: OutreachVariable }>) {
  const t = useTranslations("V2.Outreach");
  const personalised = variable === "ai";
  const name = personalised ? t("editor.aiChip") : t(`variables.${variable}`);

  return (
    <span
      className={cn(
        "rounded-md border px-2 py-px font-semibold",
        personalised
          ? "border-v2-accent bg-v2-surface text-v2-accent"
          : "border-v2-accent-tint bg-v2-accent-tint text-v2-accent",
      )}
    >
      <span aria-hidden="true">{name}</span>
      <span className="sr-only">{t("editor.variableNamed", { name })}</span>
    </span>
  );
}
