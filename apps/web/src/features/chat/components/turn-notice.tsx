"use client";

import { CircleStopIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * How a turn that did not finish ends. A stopped turn is the Member's own
 * choice, so it is a quiet line. An interrupted one is not, so it offers
 * Retry, which stays disabled while the retry is under way.
 */
export function TurnNotice(
  props: Readonly<
    | { kind: "stopped" }
    | { kind: "interrupted"; onRetry: () => void; retrying: boolean }
  >,
) {
  const t = useTranslations("Product.Chat.notices");

  if (props.kind === "stopped") {
    return (
      <p className="flex items-center gap-1.5 type-caption text-muted-foreground">
        <CircleStopIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {t("stopped")}
      </p>
    );
  }
  return (
    <Alert variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertDescription>{t("interrupted.message")}</AlertDescription>
      <div className="col-start-2 pt-1.5">
        <Button
          aria-busy={props.retrying}
          disabled={props.retrying}
          onClick={props.onRetry}
          size="sm"
          type="button"
          variant="outline"
        >
          {props.retrying ? t("interrupted.retrying") : t("interrupted.retry")}
        </Button>
      </div>
    </Alert>
  );
}
