"use client";

import { useActionState, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  loadClientMailboxRemediationAction,
  mutateClientMailboxAction,
} from "../client-mailbox-actions";
import {
  idleClientMailboxMutationState,
  type ClientMailboxRemediationState,
  type ClientMailboxMutationState,
} from "../client-mailbox-view";
import { ClientMailboxFeedback } from "./client-mailbox-feedback";

const initial: ClientMailboxRemediationState = { status: "idle" };
const reasonKeys = {
  wrong_address: "remediation.reasons.wrong_address",
  connection_unconfirmed: "remediation.reasons.connection_unconfirmed",
  revoked: "remediation.reasons.revoked",
  expired: "remediation.reasons.expired",
  ownership_conflict: "remediation.reasons.ownership_conflict",
} as const;

type Loaded = Extract<
  ClientMailboxRemediationState,
  { status: "ready" }
>["view"];
function ResolutionForm({
  companyId,
  roleId,
  lockVersion,
  sessionId,
  canResolve,
}: Readonly<{
  companyId: string;
  roleId: string | null;
  lockVersion: number;
  sessionId: string;
  canResolve: boolean;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const key = useRef<string | null>(null);
  const [resolution, setResolution] = useState("");
  const [state, action, pending] = useActionState(
    async (previous: ClientMailboxMutationState, form: FormData) => {
      key.current ??= crypto.randomUUID();
      form.set("idempotencyKey", key.current);
      return mutateClientMailboxAction(previous, form);
    },
    idleClientMailboxMutationState,
  );
  return (
    <form action={action} className="flex flex-col gap-3" aria-busy={pending}>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="roleId" value={roleId ?? ""} />
      <input type="hidden" name="resourceId" value={sessionId} />
      <input type="hidden" name="expectedLockVersion" value={lockVersion} />
      <input type="hidden" name="action" value="resolve_remediation" />
      <RadioGroup
        name="remediationResolution"
        value={resolution}
        onValueChange={setResolution}
        aria-label={t("remediation.attestation")}
        required
        disabled={!canResolve || pending || state.status === "success"}
      >
        <div className="flex items-start gap-2">
          <RadioGroupItem value="account_removed" id={`${sessionId}-removed`} />
          <Label htmlFor={`${sessionId}-removed`}>
            {t("remediation.removed")}
          </Label>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem
            value="preexisting_account_retained"
            id={`${sessionId}-retained`}
          />
          <Label htmlFor={`${sessionId}-retained`}>
            {t("remediation.retained")}
          </Label>
        </div>
      </RadioGroup>
      <Button
        type="submit"
        disabled={
          !canResolve ||
          pending ||
          resolution === "" ||
          state.status === "success"
        }
      >
        {pending ? t("saving") : t("remediation.resolve")}
      </Button>
      {!canResolve ? (
        <p role="status" className="type-caption text-muted-foreground">
          {t("remediation.waiting")}
        </p>
      ) : null}
      <ClientMailboxFeedback state={state} />
    </form>
  );
}

export function ClientMailboxRemediation({
  companyId,
  roleId,
  invitationId,
}: Readonly<{
  companyId: string;
  roleId: string | null;
  invitationId: string;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const [state, action, pending] = useActionState(
    loadClientMailboxRemediationAction,
    initial,
  );
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {t("remediation.review")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{t("remediation.title")}</DialogTitle>
          <DialogDescription>{t("remediation.description")}</DialogDescription>
        </DialogHeader>
        <p className="type-body">{t("remediation.instructions")}</p>
        <form action={action}>
          <input type="hidden" name="invitationId" value={invitationId} />
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? t("refreshing") : t("remediation.load")}
          </Button>
        </form>
        {state.status === "unavailable" ? (
          <Alert>
            <AlertDescription>{t("unavailable")}</AlertDescription>
          </Alert>
        ) : null}
        {state.status === "ready" ? (
          <RemediationEntries
            view={state.view}
            companyId={companyId}
            roleId={roleId}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RemediationEntries({
  view,
  companyId,
  roleId,
}: Readonly<{ view: Loaded; companyId: string; roleId: string | null }>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  if (view.entries.length === 0)
    return (
      <p role="status" className="type-body text-muted-foreground">
        {t("remediation.empty")}
      </p>
    );
  return (
    <ul className="flex max-h-96 flex-col gap-4 overflow-y-auto">
      {view.entries.map((entry) => (
        <li
          key={entry.sessionId}
          className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
        >
          <p className="type-body font-medium break-all">
            {entry.observedEmail ?? t("remediation.unknownAccount")}
          </p>
          <p className="type-body text-muted-foreground">
            {t(reasonKeys[entry.reason])}
          </p>
          {entry.resolvedAt !== null ? (
            <p className="type-caption">{t("remediation.resolved")}</p>
          ) : (
            <ResolutionForm
              key={`${entry.sessionId}-${view.lockVersion}`}
              companyId={companyId}
              roleId={roleId}
              lockVersion={view.lockVersion}
              sessionId={entry.sessionId}
              canResolve={entry.canResolve}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
