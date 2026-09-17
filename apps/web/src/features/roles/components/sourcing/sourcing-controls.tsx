import { useTranslations } from "next-intl";
import { CheckIcon, PlayIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

/**
 * Approve and Run, rendered disabled and honest: F5 wires approval and F6
 * wires the run. Neither control does anything yet, and this card says so
 * rather than showing a state nothing produces.
 */
export function SourcingControls() {
  const t = useTranslations("Product.Role.sourcing");

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="type-card-title">{t("approval.title")}</h2>
          <p className="type-caption text-muted-foreground">
            {t("approval.notAvailable")}
          </p>
        </div>
        <Button type="button" disabled>
          <CheckIcon data-icon="inline-start" aria-hidden="true" />
          {t("approval.approve")}
        </Button>
      </div>

      <Separator />

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="type-card-title">{t("run.title")}</h2>
          <p className="type-caption text-muted-foreground">
            {t("run.notAvailable")}
          </p>
        </div>
        <Button type="button" disabled>
          <PlayIcon data-icon="inline-start" aria-hidden="true" />
          {t("run.run")}
        </Button>
      </div>
    </Card>
  );
}
