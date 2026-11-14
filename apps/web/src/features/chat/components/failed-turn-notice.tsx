"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** The closed codes of a failed turn, grouped by what the Member can do about them. */
const messageKeys = {
  configuration_unavailable: "notSetUp",
  context_too_large: "tooLong",
  model_output_invalid: "generic",
  provider_authentication_failed: "notSetUp",
  provider_rate_limited: "rateLimited",
  provider_refused: "generic",
  provider_timeout: "tooSlow",
  provider_unavailable: "generic",
  provider_unknown_failure: "generic",
  turn_deadline_exceeded: "tooSlow",
} as const;

type FailedCode = keyof typeof messageKeys;

function messageKeyFor(code: string | null) {
  return code !== null && code in messageKeys
    ? messageKeys[code as FailedCode]
    : "generic";
}

/**
 * A turn that ended in failure: what went wrong in words, never the code or the
 * provider's message, and a Retry for the Member who owns the chat. A chat that
 * is too long cannot be retried, so it offers none.
 */
export function FailedTurnNotice({
  errorCode,
  onRetry,
  retrying,
}: Readonly<{
  errorCode: string | null;
  /** Null for a reader who cannot reply. */
  onRetry: (() => void) | null;
  retrying: boolean;
}>) {
  const t = useTranslations("Product.Chat.shell.conversation");
  const key = messageKeyFor(errorCode);
  return (
    <Alert variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("failedTitle")}</AlertTitle>
      <AlertDescription>{t(`failed.${key}`)}</AlertDescription>
      {onRetry === null || key === "tooLong" ? null : (
        <div className="col-start-2 pt-1.5">
          <Button
            aria-busy={retrying}
            disabled={retrying}
            onClick={onRetry}
            size="sm"
            type="button"
            variant="outline"
          >
            {retrying ? t("failedRetrying") : t("failedRetry")}
          </Button>
        </div>
      )}
    </Alert>
  );
}
