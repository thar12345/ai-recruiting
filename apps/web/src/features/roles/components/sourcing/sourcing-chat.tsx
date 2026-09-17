import { useTranslations } from "next-intl";
import { SparklesIcon, FileTextIcon, ArrowUpIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

function ContextChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 type-caption font-semibold text-foreground">
      <FileTextIcon
        aria-hidden="true"
        className="size-3 text-muted-foreground"
      />
      {label}
    </span>
  );
}

/**
 * The chat composer, rendered disabled and honest rather than with sample
 * messages: F3 wires a fake agent, and F4 a real one. Nothing here sends a
 * message or runs a timer.
 */
export function SourcingChat() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <Card className="min-h-0 gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="flex items-center gap-2 type-section-title">
          <SparklesIcon aria-hidden="true" className="size-4 text-info" />
          <h2>{t("chat.title")}</h2>
        </CardTitle>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="type-caption text-muted-foreground">
            {t("chat.contextLabel")}
          </span>
          <ContextChip label={t("chat.roleBrain")} />
          <ContextChip label={t("chat.companyBrain")} />
        </div>
      </CardHeader>

      <div className="flex min-h-64 flex-1 items-center justify-center p-4 lg:min-h-0">
        <p className="max-w-sm text-center type-body text-muted-foreground">
          {t("chat.notAvailable")}
        </p>
      </div>

      <div className="border-t bg-muted/30 p-3">
        <label htmlFor="sourcing-chat-input-disabled" className="sr-only">
          {t("chat.inputLabel")}
        </label>
        <div className="flex flex-col gap-2 rounded-xl border border-input bg-background p-2">
          <Textarea
            id="sourcing-chat-input-disabled"
            disabled
            rows={2}
            placeholder={t("chat.inputPlaceholder")}
            className="max-h-40 min-h-12 resize-none border-0 p-1 shadow-none dark:bg-transparent"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="type-caption text-muted-foreground">
              {t("chat.inputHint")}
            </span>
            <Button type="button" size="icon-sm" disabled>
              <ArrowUpIcon aria-hidden="true" />
              <span className="sr-only">{t("chat.send")}</span>
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
