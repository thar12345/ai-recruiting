"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  idleLinkedInIncidentOwnerActionState,
  type LinkedInIncidentOwnerActionState,
} from "@/features/companies/company-linkedin-incident-action-state";
import { changeLinkedInSenderIncidentOwnerAction } from "@/features/companies/company-linkedin-incident-actions";
import type {
  CompanyLinkedInIncidentCardItem,
  CompanyLinkedInIncidentsView,
} from "@/features/companies/company-linkedin-incident-data";

type Members = CompanyLinkedInIncidentsView["eligibleMembers"];
type ConfirmedChange = Readonly<{
  incidentId: string;
  outcome: "claimed" | "reassigned" | "replayed";
}>;

/**
 * The Company page's unresolved LinkedIn sender incidents. Each names its
 * owner, whether that owner still has access, the Roles it holds, where to
 * reconnect from, and offers an explicit claim or reassignment. The owner on
 * screen is always the one the server returned: a change is announced only
 * after the database confirmed it, and the list is then refreshed.
 */
export function CompanyLinkedInSendersCard({
  view,
}: Readonly<{ view: CompanyLinkedInIncidentsView }>) {
  const t = useTranslations("Product.Companies.linkedinSenders");
  const [confirmed, setConfirmed] = useState<ConfirmedChange | null>(null);
  const titleId = useId();
  return (
    <Card
      id="linkedin-senders"
      role="region"
      aria-labelledby={titleId}
      data-linkedin-senders-card="ready"
    >
      <CardHeader>
        <CardTitle>
          <h2 id={titleId}>{t("title")}</h2>
        </CardTitle>
        <CardDescription>
          {t("description", { company: view.companyName })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="flex flex-col gap-3">
          {view.incidents.map((incident) => (
            <li key={incident.incidentId}>
              <IncidentItem
                incident={incident}
                members={view.eligibleMembers}
                membersTruncated={view.eligibleMembersTruncated}
                viewerMemberId={view.viewerMemberId}
                confirmed={
                  confirmed?.incidentId === incident.incidentId
                    ? confirmed.outcome
                    : null
                }
                onConfirmed={(outcome) =>
                  setConfirmed({ incidentId: incident.incidentId, outcome })
                }
              />
            </li>
          ))}
        </ul>
        {view.incidentsTruncated ? (
          <p className="text-sm text-muted-foreground">
            {t("incidentsTruncated")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function reconnectHref(incident: CompanyLinkedInIncidentCardItem) {
  return incident.reconnectRoleId === null
    ? null
    : (`/roles/${incident.reconnectRoleId}/outreach?linkedinReconnect=${incident.senderAccountId}#linkedin-setup` as Route);
}

function IncidentItem({
  incident,
  members,
  membersTruncated,
  viewerMemberId,
  confirmed,
  onConfirmed,
}: Readonly<{
  incident: CompanyLinkedInIncidentCardItem;
  members: Members;
  membersTruncated: boolean;
  viewerMemberId: string;
  confirmed: ConfirmedChange["outcome"] | null;
  onConfirmed: (outcome: ConfirmedChange["outcome"]) => void;
}>) {
  const t = useTranslations("Product.Companies.linkedinSenders");
  const format = useFormatter();
  const href = reconnectHref(incident);
  const reconnectRole = incident.affectedRoles.find(
    (role) => role.roleId === incident.reconnectRoleId,
  );
  // The dialog that held focus closes on a confirmed change, and its trigger
  // is rebuilt once the refreshed owner arrives; focus rests on the item.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (confirmed !== null) headingRef.current?.focus();
  }, [confirmed, incident.ownerLockVersion]);
  return (
    <section
      aria-label={incident.senderFullName}
      className="flex flex-col gap-3 rounded-lg border p-3"
      data-linkedin-incident={incident.incidentId}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 ref={headingRef} tabIndex={-1} className="type-label font-medium">
          {incident.senderFullName}
        </h3>
        <Badge variant="destructive">{t("disconnected")}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("openedAt", {
          date: format.dateTime(new Date(incident.openedAt), {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        })}
      </p>
      <p className="text-sm">
        {incident.viewerIsOwner
          ? t("ownerYou")
          : t("owner", { name: incident.ownerName })}
      </p>
      {incident.ownerAuthorized ? null : (
        <Alert variant="warning" data-linkedin-incident-handoff>
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("needsHandoff.title")}</AlertTitle>
          <AlertDescription>
            {t("needsHandoff.description", { name: incident.ownerName })}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{t("affectedRoles")}</p>
        {incident.affectedRoles.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noRoles")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {incident.affectedRoles.map((role) => (
              <li
                key={role.roleId}
                className="flex min-w-0 flex-wrap gap-x-2 break-words"
              >
                <Link
                  className="underline underline-offset-4"
                  href={`/roles/${role.roleId}/outreach` as Route}
                >
                  {role.title}
                </Link>
                <span className="text-muted-foreground">
                  {role.current ? t("roleCurrent") : t("rolePast")}
                </span>
              </li>
            ))}
          </ul>
        )}
        {incident.affectedRolesTruncated ? (
          <p className="text-sm text-muted-foreground">{t("rolesTruncated")}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {href === null ? (
          <p className="text-sm text-muted-foreground">
            {t("reconnectNoRole")}
          </p>
        ) : (
          <Link className={buttonVariants({ variant: "outline" })} href={href}>
            {reconnectRole === undefined
              ? t("reconnect")
              : t("reconnectFrom", { role: reconnectRole.title })}
          </Link>
        )}
        <OwnerChangeDialog
          key={incident.ownerLockVersion}
          incident={incident}
          members={members}
          membersTruncated={membersTruncated}
          viewerMemberId={viewerMemberId}
          onConfirmed={onConfirmed}
        />
      </div>
      {confirmed === null ? null : (
        <p role="status" className="text-sm">
          {t(`ownerChange.success.${confirmed}`)}
        </p>
      )}
    </section>
  );
}

function OwnerChangeDialog({
  incident,
  members,
  membersTruncated,
  viewerMemberId,
  onConfirmed,
}: Readonly<{
  incident: CompanyLinkedInIncidentCardItem;
  members: Members;
  membersTruncated: boolean;
  viewerMemberId: string;
  onConfirmed: (outcome: ConfirmedChange["outcome"]) => void;
}>) {
  const t = useTranslations("Product.Companies.linkedinSenders.ownerChange");
  const common = useTranslations("Product.Common");
  const router = useRouter();
  const fieldId = useId();
  const candidates = members.filter(
    (member) => member.id !== incident.ownerMemberId,
  );
  const viewerCandidate = candidates.find(
    (member) => member.id === viewerMemberId,
  );
  const [open, setOpen] = useState(false);
  const [targetMemberId, setTargetMemberId] = useState<string | null>(
    viewerCandidate?.id ?? null,
  );
  // One key per chosen target: retrying the same choice replays safely, and
  // choosing someone else is a different intent with a different key.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, submit, pending] = useActionState(
    async (previous: LinkedInIncidentOwnerActionState, formData: FormData) => {
      const result = await changeLinkedInSenderIncidentOwnerAction(
        previous,
        formData,
      );
      if (result.status === "success") {
        setOpen(false);
        onConfirmed(result.outcome);
        router.refresh();
      }
      return result;
    },
    idleLinkedInIncidentOwnerActionState,
  );
  const target = candidates.find((member) => member.id === targetMemberId);
  const items = candidates.map((member) => ({
    value: member.id,
    label:
      member.id === viewerMemberId
        ? t("you", { name: member.displayName })
        : member.displayName,
  }));
  const unchangedOwner =
    state.status === "unchanged"
      ? members.find((member) => member.id === state.ownerMemberId)
      : undefined;
  const conflictOwner =
    state.status === "error" && state.code === "conflict"
      ? members.find((member) => member.id === state.ownerMemberId)
      : undefined;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        {viewerCandidate === undefined ? t("triggerReassign") : t("trigger")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>
            {t("title", { sender: incident.senderFullName })}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">{t("noAuthority")}</p>
        <p className="text-sm">{t("current", { name: incident.ownerName })}</p>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noEligible")}</p>
        ) : (
          <form action={submit} className="flex flex-col gap-4">
            <input
              type="hidden"
              name="incidentId"
              value={incident.incidentId}
            />
            <input
              type="hidden"
              name="targetMemberId"
              value={targetMemberId ?? ""}
            />
            <input
              type="hidden"
              name="expectedOwnerLockVersion"
              value={String(incident.ownerLockVersion)}
            />
            <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
            <Field>
              <FieldLabel htmlFor={`${fieldId}-target`}>
                {t("memberLabel")}
              </FieldLabel>
              <Select
                items={items}
                value={targetMemberId}
                onValueChange={(next) => {
                  if (typeof next !== "string") return;
                  setTargetMemberId(next);
                  setIdempotencyKey(crypto.randomUUID());
                }}
                disabled={pending}
              >
                <SelectTrigger id={`${fieldId}-target`} className="w-full">
                  <SelectValue placeholder={t("memberPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {membersTruncated ? (
                <FieldDescription>{t("membersTruncated")}</FieldDescription>
              ) : null}
            </Field>
            {state.status === "unchanged" ? (
              <p role="status" className="text-sm">
                {unchangedOwner === undefined
                  ? t("unchangedUnknown")
                  : t("unchanged", { name: unchangedOwner.displayName })}
              </p>
            ) : null}
            {state.status === "error" ? (
              <Alert variant="destructive" role="alert">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription className="flex flex-col gap-1">
                  <span>{t(`errors.${state.code}`)}</span>
                  {conflictOwner === undefined ? null : (
                    <span>
                      {t("conflictOwner", { name: conflictOwner.displayName })}
                    </span>
                  )}
                </AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                {common("cancel")}
              </DialogClose>
              {state.status === "error" &&
              (state.code === "conflict" ||
                state.code === "resolved" ||
                state.code === "not_found") ? (
                <Button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    router.refresh();
                  }}
                >
                  {t("refresh")}
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={pending || target === undefined}
                  aria-busy={pending}
                >
                  {target === undefined
                    ? t("confirmEmpty")
                    : target.id === viewerMemberId
                      ? t("confirmClaim")
                      : t("confirm", { name: target.displayName })}
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
