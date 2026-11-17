"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { ClientMailboxesData } from "../client-mailbox-view";
import {
  ClientMailboxInviteForm,
  ClientMailboxMutationForm,
} from "./client-mailbox-card";
import { AddMailboxDialog } from "./add-mailbox-dialog";

type Scope = Readonly<{ companyId: string; roleId: string | null }>;

export function ConnectClientEmailDialog({
  scope,
  disabled = false,
}: Readonly<{ scope: Scope; disabled?: boolean }>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  return (
    <Dialog>
      <DialogTrigger
        render={<Button size="sm" variant="outline" disabled={disabled} />}
      >
        {t("connectEmail")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("connectTitle")}</DialogTitle>
          <DialogDescription>
            {scope.roleId === null
              ? t("companyInviteDescription")
              : t("description")}
          </DialogDescription>
        </DialogHeader>
        <ClientMailboxInviteForm scope={scope} />
      </DialogContent>
    </Dialog>
  );
}

export function RoleAddMailboxDialog({
  data,
  roleId,
  companySlug,
  domainName,
  onAdded,
}: Readonly<{
  data: ClientMailboxesData;
  roleId: string;
  companySlug?: string;
  domainName: string | null;
  onAdded?: () => void;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const sending = useTranslations("Product.Outreach.sending");
  const router = useRouter();
  const [mode, setMode] = useState<
    "options" | "connect" | "available" | "provisioned" | null
  >(null);
  const view =
    data.status === "ready" && data.view.roleId === roleId ? data.view : null;
  const available =
    view?.mailboxes.filter(
      (mailbox) => mailbox.status === "connected" && mailbox.roleId === null,
    ) ?? [];
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setMode("options")}>
        <PlusIcon aria-hidden="true" />
        {sending("addMailbox.trigger")}
      </Button>
      <Dialog
        open={mode !== null && mode !== "provisioned"}
        onOpenChange={(open) => {
          if (!open) setMode(null);
        }}
      >
        <DialogContent closeLabel={t("close")} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{sending("addMailbox.title")}</DialogTitle>
            <DialogDescription>
              {mode === "available"
                ? t("availableDescription")
                : t("options.description")}
            </DialogDescription>
          </DialogHeader>
          {mode === "options" ? (
            <div className="flex flex-col gap-3">
              <Button
                variant="outline"
                disabled={view === null}
                onClick={() => setMode("connect")}
              >
                {t("options.connect")}
              </Button>
              <Button
                variant="outline"
                disabled={view === null}
                onClick={() => setMode("available")}
              >
                {t("options.available")}
              </Button>
              <Button
                variant="outline"
                disabled={domainName === null}
                onClick={() => setMode("provisioned")}
              >
                {t("options.provisioned")}
              </Button>
              {domainName === null ? (
                <p className="type-caption text-muted-foreground">
                  {t("options.provisionedUnavailable")}
                </p>
              ) : null}
              {view === null ? (
                <>
                  <p role="alert" className="type-body">
                    {t("unavailable")}
                  </p>
                  <Button variant="outline" onClick={() => router.refresh()}>
                    {t("retry")}
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
          {mode === "connect" && view !== null ? (
            <ClientMailboxInviteForm scope={view} />
          ) : null}
          {mode === "available" && view !== null ? (
            <div className="flex flex-col gap-3">
              <p className="type-caption text-muted-foreground">
                {t("noAutomaticSending")}
              </p>
              {available.length === 0 ? (
                <p className="type-body text-muted-foreground">
                  {t("availableEmpty")}
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {available.map((mailbox) => (
                    <li key={mailbox.id} className="rounded-lg border p-3">
                      <p className="mb-3 type-body break-all">
                        {mailbox.email}
                      </p>
                      <ClientMailboxMutationForm
                        key={`${mailbox.id}-${mailbox.lockVersion}`}
                        scope={view}
                        onSuccess={() => setMode(null)}
                        actionKind="attach"
                        resourceId={mailbox.id}
                        lockVersion={mailbox.lockVersion}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
          {companySlug !== undefined ? (
            <Link
              className="type-body underline"
              href={`/companies/${companySlug}`}
            >
              {t("manageCompany")}
            </Link>
          ) : null}
          {mode !== "options" ? (
            <Button variant="ghost" onClick={() => setMode("options")}>
              {t("options.back")}
            </Button>
          ) : null}
        </DialogContent>
      </Dialog>
      {mode === "provisioned" && domainName !== null ? (
        <AddMailboxDialog
          defaultOpen
          hideTrigger
          domainName={domainName}
          roleId={roleId}
          onClosed={() => setMode(null)}
          {...(onAdded === undefined ? {} : { onAdded })}
        />
      ) : null}
    </>
  );
}
