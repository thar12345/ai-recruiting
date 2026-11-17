"use client";

import { useActionState, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  createClientMailboxInvitationAction,
  mutateClientMailboxAction,
} from "../client-mailbox-actions";
import {
  idleClientMailboxMutationState,
  type ClientMailboxMutationState,
  type ClientMailboxesData,
} from "../client-mailbox-view";
import { ClientMailboxRemediation } from "./client-mailbox-remediation";
import { ClientMailboxFeedback } from "./client-mailbox-feedback";

type MailboxRole = Readonly<{ roleId: string; title: string }>;
type Scope = Readonly<{ companyId: string; roleId: string | null }>;
const mailboxVariants = {
  connected: "success",
  disconnecting: "secondary",
  disconnected: "secondary",
} as const;
const revocableInvitationStatuses: ReadonlySet<string> = new Set([
  "pending",
  "connecting",
  "failed",
  "uncertain",
  "expired",
]);
const statusKeys = {
  pending: "statuses.pending",
  connecting: "statuses.connecting",
  connected: "statuses.connected",
  expired: "statuses.expired",
  revoked: "statuses.revoked",
  failed: "statuses.failed",
  uncertain: "statuses.uncertain",
  disconnecting: "statuses.disconnecting",
  disconnected: "statuses.disconnected",
} as const;

export function ClientMailboxInviteForm({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const id = useId();
  const [draft, setDraft] = useState({
    email: "",
    firstName: "",
    lastName: "",
    title: "",
  });
  const [state, action, pending] = useActionState(
    async (previous: ClientMailboxMutationState, form: FormData) => {
      // Invite links are intentionally not stored in plaintext. A new request
      // creates new tokens; uncertain requests are visible in the invitation list.
      form.set("idempotencyKey", crypto.randomUUID());
      return createClientMailboxInvitationAction(previous, form);
    },
    idleClientMailboxMutationState,
  );
  return (
    <form
      action={action}
      className="flex min-w-0 flex-col gap-3"
      aria-busy={pending}
    >
      <p className="type-body text-muted-foreground">
        {t("inviteDescription")}
      </p>
      <input type="hidden" name="companyId" value={scope.companyId} />
      <input type="hidden" name="roleId" value={scope.roleId ?? ""} />
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-email`}>{t("email")}</Label>
        <Input
          id={`${id}-email`}
          name="email"
          value={draft.email}
          onChange={(event) =>
            setDraft((current) => ({ ...current, email: event.target.value }))
          }
          type="email"
          required
          maxLength={254}
          autoComplete="email"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-first`}>{t("firstName")}</Label>
          <Input
            id={`${id}-first`}
            name="firstName"
            value={draft.firstName}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                firstName: event.target.value,
              }))
            }
            required
            maxLength={60}
            autoComplete="given-name"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-last`}>{t("lastName")}</Label>
          <Input
            id={`${id}-last`}
            name="lastName"
            value={draft.lastName}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                lastName: event.target.value,
              }))
            }
            required
            maxLength={60}
            autoComplete="family-name"
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-title`}>{t("senderTitle")}</Label>
        <Input
          id={`${id}-title`}
          name="title"
          value={draft.title}
          onChange={(event) =>
            setDraft((current) => ({ ...current, title: event.target.value }))
          }
          required
          maxLength={60}
          autoComplete="organization-title"
        />
      </div>
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("creating") : t("create")}
      </Button>
      <ClientMailboxFeedback state={state} />
    </form>
  );
}

export function ClientMailboxMutationForm({
  scope,
  actionKind,
  resourceId,
  lockVersion,
  confirm = false,
  onSuccess,
}: Readonly<{
  scope: Scope;
  actionKind: "revoke" | "assign" | "attach" | "disconnect";
  resourceId: string;
  lockVersion: number;
  confirm?: boolean;
  onSuccess?: () => void;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const id = useId();
  const key = useRef<string | null>(null);
  const [state, action, pending] = useActionState(
    async (previous: ClientMailboxMutationState, form: FormData) => {
      key.current ??= crypto.randomUUID();
      form.set("idempotencyKey", key.current);
      const result = await mutateClientMailboxAction(previous, form);
      if (result.status === "success") onSuccess?.();
      return result;
    },
    idleClientMailboxMutationState,
  );
  return (
    <form
      action={action}
      className="flex min-w-0 flex-col gap-3"
      aria-busy={pending}
    >
      <input type="hidden" name="companyId" value={scope.companyId} />
      <input type="hidden" name="roleId" value={scope.roleId ?? ""} />
      <input type="hidden" name="resourceId" value={resourceId} />
      <input type="hidden" name="expectedLockVersion" value={lockVersion} />
      <input type="hidden" name="action" value={actionKind} />
      {actionKind === "assign" ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="type-label">{t("followups.title")}</legend>
          <RadioGroup
            name="followupPolicy"
            required
            aria-label={t("followups.title")}
          >
            <div className="flex items-start gap-3">
              <RadioGroupItem id={`${id}-finish`} value="finish" />
              <Label
                htmlFor={`${id}-finish`}
                className="flex flex-col items-start gap-1"
              >
                <span>{t("followups.finish")}</span>
                <span className="type-caption font-normal text-muted-foreground">
                  {t("followups.finishDescription")}
                </span>
              </Label>
            </div>
            <div className="flex items-start gap-3">
              <RadioGroupItem id={`${id}-stop`} value="stop" />
              <Label
                htmlFor={`${id}-stop`}
                className="flex flex-col items-start gap-1"
              >
                <span>{t("followups.stop")}</span>
                <span className="type-caption font-normal text-muted-foreground">
                  {t("followups.stopDescription")}
                </span>
              </Label>
            </div>
          </RadioGroup>
        </fieldset>
      ) : null}
      <ClientMailboxFeedback state={state} />
      <Button
        type="submit"
        variant={actionKind === "disconnect" ? "destructive" : "outline"}
        disabled={pending || state.status === "success"}
      >
        {pending
          ? t("saving")
          : confirm
            ? t("confirm")
            : actionKind === "attach"
              ? t("useInbox")
              : t("revoke")}
      </Button>
    </form>
  );
}

export function MailboxMutationDialog({
  scope,
  actionKind,
  resourceId,
  lockVersion,
  email,
  roles,
}: Readonly<{
  scope: Scope;
  actionKind: "assign" | "disconnect";
  resourceId: string;
  lockVersion: number;
  email: string;
  roles?: readonly MailboxRole[] | null;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const chooseRole = actionKind === "assign";
  const targetRoleId = chooseRole
    ? roles?.some((role) => role.roleId === selectedRoleId)
      ? selectedRoleId
      : null
    : scope.roleId;
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSelectedRoleId(null);
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {actionKind === "assign" ? t("transfer") : t("disconnect")}
      </DialogTrigger>
      <DialogContent closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>
            {actionKind === "assign" ? t("assignTitle") : t("disconnectTitle")}
          </DialogTitle>
          <DialogDescription>
            {actionKind === "assign"
              ? t("assignDescription")
              : t("disconnectDescription")}
          </DialogDescription>
        </DialogHeader>
        <p className="type-body font-medium break-all">{email}</p>
        {chooseRole ? (
          roles === null || roles === undefined ? (
            <p role="alert" className="type-body">
              {t("rolesUnavailable")}
            </p>
          ) : roles.length === 0 ? (
            <p className="type-body text-muted-foreground">
              {t("noTargetRoles")}
            </p>
          ) : (
            <fieldset className="flex flex-col gap-3">
              <legend className="type-label">{t("targetRole")}</legend>
              <RadioGroup
                aria-label={t("targetRole")}
                value={selectedRoleId ?? ""}
                onValueChange={setSelectedRoleId}
              >
                {roles.map((role) => (
                  <div className="flex items-center gap-3" key={role.roleId}>
                    <RadioGroupItem
                      id={`${id}-${role.roleId}`}
                      value={role.roleId}
                    />
                    <Label htmlFor={`${id}-${role.roleId}`}>{role.title}</Label>
                  </div>
                ))}
              </RadioGroup>
            </fieldset>
          )
        ) : null}
        {actionKind === "disconnect" || targetRoleId !== null ? (
          <ClientMailboxMutationForm
            key={`${resourceId}-${lockVersion}-${actionKind}-${targetRoleId}`}
            scope={{ ...scope, roleId: targetRoleId }}
            actionKind={actionKind}
            resourceId={resourceId}
            lockVersion={lockVersion}
            onSuccess={() => {
              setOpen(false);
              setSelectedRoleId(null);
            }}
            confirm
          />
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>
            {t("cancel")}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ClientMailboxInventory({
  data,
  roles,
}: Readonly<{
  data: ClientMailboxesData;
  roles?: readonly MailboxRole[] | null;
}>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const format = useFormatter();
  const id = useId();
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  if (data.status === "not_found") return null;
  const view = data.status === "ready" ? data.view : null;
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="flex min-w-0 flex-col gap-4">
        <h3 id={id} className="type-label">
          {t("title")}
        </h3>
        <div className="flex min-w-0 flex-col gap-4">
          {view === null ? (
            <Alert>
              <AlertDescription>{t("unavailable")}</AlertDescription>
            </Alert>
          ) : (
            <>
              <p className="type-body">{t("noAutomaticSending")}</p>
              <p className="type-caption text-muted-foreground">{t("limit")}</p>

              <div className="flex flex-col gap-3">
                <h4 className="type-label">{t("mailboxes")}</h4>
                {view.mailboxes.length === 0 ? (
                  <p className="type-body text-muted-foreground">
                    {t("empty")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {view.mailboxes.map((mailbox) => (
                      <li
                        key={mailbox.id}
                        className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
                      >
                        <p className="type-body font-medium break-all">
                          {mailbox.email}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Badge variant={mailboxVariants[mailbox.status]}>
                            {t(statusKeys[mailbox.status])}
                          </Badge>
                          <span className="type-caption text-muted-foreground">
                            {mailbox.roleId === null
                              ? t("unassigned")
                              : (mailbox.roleTitle ?? t("assignedElsewhere"))}
                          </span>
                        </div>
                        {mailbox.status === "connected" ? (
                          <div className="flex flex-wrap gap-2">
                            <MailboxMutationDialog
                              scope={{
                                companyId: view.companyId,
                                roleId: null,
                              }}
                              roles={
                                roles?.filter(
                                  (role) => role.roleId !== mailbox.roleId,
                                ) ?? null
                              }
                              actionKind="assign"
                              resourceId={mailbox.id}
                              lockVersion={mailbox.lockVersion}
                              email={mailbox.email}
                            />
                            <MailboxMutationDialog
                              scope={{
                                companyId: view.companyId,
                                roleId: null,
                              }}
                              actionKind="disconnect"
                              resourceId={mailbox.id}
                              lockVersion={mailbox.lockVersion}
                              email={mailbox.email}
                            />
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {view.invitations.length > 0 ? (
                <div className="flex flex-col gap-3">
                  <h4 className="type-label">{t("invitations")}</h4>
                  <p className="type-caption text-muted-foreground">
                    {t("linkNotSaved")}
                  </p>
                  <ul className="flex flex-col gap-3">
                    {view.invitations.map((invite) => (
                      <li
                        key={invite.id}
                        className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
                      >
                        <p className="type-body break-all">{invite.email}</p>
                        <Badge className="self-start" variant="secondary">
                          {t(statusKeys[invite.status])}
                        </Badge>
                        <p className="type-caption text-muted-foreground">
                          {t("expires", {
                            date: format.dateTime(
                              new Date(invite.expiresAt),
                              "shortDate",
                            ),
                          })}
                        </p>
                        {invite.remediationRequired ? (
                          <>
                            <Alert variant="warning">
                              <AlertDescription>
                                {t("remediation.notice")}
                              </AlertDescription>
                            </Alert>
                            <ClientMailboxRemediation
                              companyId={view.companyId}
                              roleId={null}
                              invitationId={invite.id}
                            />
                          </>
                        ) : null}
                        {revocableInvitationStatuses.has(invite.status) ? (
                          <ClientMailboxMutationForm
                            key={`${invite.id}-${invite.lockVersion}`}
                            scope={{ companyId: view.companyId, roleId: null }}
                            actionKind="revoke"
                            resourceId={invite.id}
                            lockVersion={invite.lockVersion}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
          <Button
            className="self-start"
            type="button"
            variant="outline"
            disabled={refreshing}
            onClick={() => refresh(() => router.refresh())}
          >
            {refreshing
              ? t("refreshing")
              : data.status === "ready"
                ? t("refresh")
                : t("retry")}
          </Button>
        </div>
      </div>
    </section>
  );
}
