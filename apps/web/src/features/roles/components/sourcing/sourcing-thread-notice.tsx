"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { InfoIcon, XIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * Says that the chat the address named is not the Role's, so the most recent
 * chat is shown instead. It sits in the chat pane rather than the list, so a
 * phone, where the list is a closed drawer, reads it too. It is a status the
 * Member can dismiss; the dismissal belongs to the chat in view.
 */
export function SourcingThreadNotice({
  notFound,
  threadId,
}: Readonly<{
  /** The address named a chat that is not this Role's. */
  notFound: boolean;
  /** The chat in view. */
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  if (!notFound || dismissedFor === threadId) return null;

  return (
    <Alert role="status" variant="info">
      <InfoIcon aria-hidden="true" />
      <AlertDescription className="flex items-start justify-between gap-2">
        <span>{t("threads.notFound")}</span>
        <Button
          className="size-11 lg:size-6"
          onClick={() => setDismissedFor(threadId)}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" />
          <span className="sr-only">{t("threads.dismissNotice")}</span>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
