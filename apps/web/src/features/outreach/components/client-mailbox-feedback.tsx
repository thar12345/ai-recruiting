"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ClientMailboxMutationState } from "../client-mailbox-view";
import { ClientMailboxCopyLink } from "./client-mailbox-copy-link";

const errorKeys = {
  invalid: "errors.invalid",
  unavailable: "errors.unavailable",
  provider_unavailable: "errors.provider_unavailable",
  forbidden: "errors.forbidden",
  not_found: "errors.not_found",
  conflict: "errors.conflict",
  role_archived: "errors.role_archived",
  mailbox_in_use: "errors.mailbox_in_use",
  ownership_conflict: "errors.ownership_conflict",
  pending_work: "errors.pending_work",
} as const;

export function ClientMailboxFeedback({
  state,
}: Readonly<{ state: ClientMailboxMutationState }>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  if (state.status === "idle") return null;
  if (state.status === "error") {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t(errorKeys[state.code])}</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" className="type-body text-success">
        {t("saved")}
      </p>
      {state.connectionPath !== undefined &&
      state.adminHelpPath !== undefined ? (
        <>
          <ClientMailboxCopyLink
            path={state.connectionPath}
            kind="connection"
          />
          <ClientMailboxCopyLink path={state.adminHelpPath} kind="admin" />
          <p className="type-caption text-muted-foreground">
            {t("linksPrivate")}
          </p>
        </>
      ) : null}
    </div>
  );
}
