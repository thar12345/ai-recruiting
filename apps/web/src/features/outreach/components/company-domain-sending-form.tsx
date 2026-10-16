"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { maximumRoleInboxes } from "@provena/application";
import { PlusIcon, XIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  loadCompanySendingDomainsAction,
  reuseCompanySendingDomainAction,
} from "../company-sending-actions";
import {
  idleReuseCompanyDomainState,
  type CompanySendingDomainsState,
  type ReuseCompanyDomainState,
} from "../company-sending-action-state";
import {
  emptyMailboxDraft,
  MailboxFields,
  type MailboxDraft,
} from "./mailbox-fields";

export function CompanyDomainSendingForm({
  roleId,
  onOrdered,
  onPendingChange,
}: Readonly<{
  roleId: string;
  onOrdered: () => void;
  onPendingChange: (pending: boolean) => void;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const id = useId();
  const [loaded, setLoaded] = useState<CompanySendingDomainsState | null>(null);
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inboxes, setInboxes] = useState<readonly MailboxDraft[]>([
    emptyMailboxDraft,
  ]);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(
    async (previous: ReuseCompanyDomainState, form: FormData) => {
      onPendingChange(true);
      try {
        const result = await reuseCompanySendingDomainAction(previous, form);
        if (result.status === "success") onOrdered();
        return result;
      } catch {
        return { status: "error", code: "unavailable" } as const;
      } finally {
        onPendingChange(false);
      }
    },
    idleReuseCompanyDomainState,
  );

  useEffect(() => {
    let cancelled = false;
    startTransition(async () => {
      let result: CompanySendingDomainsState;
      try {
        result = await loadCompanySendingDomainsAction({ roleId });
      } catch {
        result = { status: "error", code: "unavailable" };
      }
      if (!cancelled) setLoaded(result);
    });
    return () => {
      cancelled = true;
    };
  }, [roleId, reload]);

  function refreshDomains() {
    setLoaded(null);
    setReload((value) => value + 1);
  }
  if (loaded === null)
    return (
      <p
        role="status"
        aria-busy="true"
        className="type-body text-muted-foreground"
      >
        {t("reuse.loading")}
      </p>
    );
  if (loaded.status === "error")
    return (
      <Alert>
        <AlertDescription>{t("reuse.loadFailed")}</AlertDescription>
        <Button type="button" variant="outline" onClick={refreshDomains}>
          {t("reuse.refresh")}
        </Button>
      </Alert>
    );
  if (loaded.domains.length === 0)
    return (
      <p role="status" className="type-body text-muted-foreground">
        {t("reuse.empty")}
      </p>
    );

  const selected =
    loaded.domains.find((domain) => domain.id === selectedId) ??
    (selectedId === null ? loaded.domains[0] : undefined);
  function addressIssue(index: number): string | null {
    const localPart = inboxes[index]?.localPart.trim().toLowerCase() ?? "";
    if (selected?.unavailableLocalParts.includes(localPart))
      return t("reuse.addressTaken");
    if (
      localPart !== "" &&
      inboxes.some(
        (inbox, other) =>
          other !== index && inbox.localPart.trim().toLowerCase() === localPart,
      )
    )
      return t("reuse.duplicateAddress");
    return null;
  }
  const complete =
    selected !== undefined &&
    inboxes.every(
      (inbox, index) =>
        Object.values(inbox).every((value) => value.trim() !== "") &&
        addressIssue(index) === null,
    );

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="roleId" value={roleId} />
      <input
        type="hidden"
        name="companySendingDomainId"
        value={selected?.id ?? ""}
      />
      <input
        type="hidden"
        name="expectedRoleLockVersion"
        value={loaded.roleLockVersion}
      />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input type="hidden" name="inboxes" value={JSON.stringify(inboxes)} />
      <Field>
        <FieldLabel htmlFor={`${id}-domain`}>
          {t("reuse.domainLabel")}
        </FieldLabel>
        <Select
          value={selected?.id ?? null}
          onValueChange={setSelectedId}
          disabled={pending}
          items={loaded.domains.map((domain) => ({
            value: domain.id,
            label: domain.domainName,
          }))}
        >
          <SelectTrigger
            id={`${id}-domain`}
            className="w-full"
            aria-describedby={`${id}-domain-help`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {loaded.domains.map((domain) => (
              <SelectItem key={domain.id} value={domain.id}>
                {domain.domainName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription id={`${id}-domain-help`}>
          {t("reuse.domainHelp")}
        </FieldDescription>
      </Field>
      <ul className="flex flex-col gap-3">
        {inboxes.map((inbox, index) => (
          <li key={index} className="flex flex-col gap-3 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {t("order.fields.mailboxHeading", { position: index + 1 })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={inboxes.length === 1 || pending}
                aria-label={t("order.removeInbox", { position: index + 1 })}
                onClick={() =>
                  setInboxes((current) =>
                    current.filter((_, other) => other !== index),
                  )
                }
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
            <MailboxFields
              domain={selected?.domainName ?? ""}
              draft={inbox}
              idPrefix={`${id}-inbox-${String(index)}`}
              disabled={pending}
              issueFor={(field) =>
                field === "localPart" ? addressIssue(index) : null
              }
              onChange={(patch) =>
                setInboxes((current) =>
                  current.map((entry, other) =>
                    other === index ? { ...entry, ...patch } : entry,
                  ),
                )
              }
            />
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        disabled={pending || inboxes.length >= maximumRoleInboxes}
        onClick={() => setInboxes((current) => [...current, emptyMailboxDraft])}
      >
        <PlusIcon aria-hidden="true" />
        {t("order.addInbox")}
      </Button>
      <p className="type-body text-muted-foreground">
        {t("reuse.mailboxHelp")}
      </p>
      {state.status === "error" ? (
        <Alert variant="destructive">
          <AlertDescription>{t(`reuse.errors.${state.code}`)}</AlertDescription>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={refreshDomains}
          >
            {t("reuse.refresh")}
          </Button>
        </Alert>
      ) : null}
      {state.status === "success" ? (
        <p role="status">{t("reuse.ordered")}</p>
      ) : null}
      <DialogFooter>
        <DialogClose
          render={<Button type="button" variant="outline" disabled={pending} />}
        >
          {t("actions.cancel")}
        </DialogClose>
        <Button
          type="submit"
          disabled={!complete || pending || state.status === "success"}
        >
          {pending ? t("reuse.confirmPending") : t("reuse.confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}
