import Link from "next/link";
import type { Route } from "next";
import { BanIcon, SendIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import type { OutreachSuggestion } from "@/features/chat/pack-panel-view-model";

/**
 * After approvals, where to go next: the Role's Outreach page, offered for the
 * approved people who are not suppressed. When every approved person is
 * suppressed it says so and offers nothing; when none is approved it is not
 * drawn. A suppressed person is never counted into the number it states.
 */
export function PackOutreachSuggestion({
  roleId,
  suggestion,
}: Readonly<{ roleId: string; suggestion: OutreachSuggestion }>) {
  const t = useTranslations("Product.Chat.packPanel.outreach");
  if (suggestion.kind === "hidden") return null;
  if (suggestion.kind === "blocked") {
    return (
      <Alert role="status" variant="info">
        <BanIcon aria-hidden="true" />
        <AlertDescription>{t("blocked")}</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <p className="type-body font-medium">
        {t("suggestion", { count: suggestion.count })}
      </p>
      {suggestion.suppressedLeftOut ? (
        <p className="type-caption text-muted-foreground">
          {t("suppressedLeftOut")}
        </p>
      ) : null}
      <Link
        className={buttonVariants({ size: "sm", variant: "outline" })}
        href={`/roles/${roleId}/outreach` as Route}
      >
        <SendIcon aria-hidden="true" data-icon="inline-start" />
        {t("link")}
      </Link>
    </div>
  );
}
