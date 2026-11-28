"use client";
import { useActionState, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  commandClientLinkedInAction,
  attachClientLinkedInSenderAction,
} from "../client-linkedin-actions";
import {
  idleClientLinkedInMutationState,
  type ClientLinkedInSetupData,
} from "../client-linkedin-view";
const terminalInvitationStatuses = ["revoked", "expired"];
function RevokeInvitation({
  companyId,
  roleId,
  invitationId,
  lockVersion,
  onRevoked,
}: {
  companyId: string;
  roleId: string;
  invitationId: string;
  lockVersion: number;
  onRevoked: () => void;
}) {
  const t = useTranslations("Product.Outreach.linkedinConnection");
  const [state, action, pending] = useActionState(
    async (
      previous: typeof idleClientLinkedInMutationState,
      form: FormData,
    ) => {
      const result = await commandClientLinkedInAction(previous, form);
      if (result.status === "success") onRevoked();
      return result;
    },
    idleClientLinkedInMutationState,
  );
  const [key] = useState(() => crypto.randomUUID());
  return (
    <form action={action} data-outreach-mutation aria-busy={pending}>
      <input type="hidden" name="action" value="revoke" />
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <input type="hidden" name="lockVersion" value={String(lockVersion)} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <Button
        variant="outline"
        type="submit"
        disabled={pending || state.status === "success"}
      >
        {t("revoke")}
      </Button>
      {state.status === "success" && (
        <p role="status" className="text-sm">
          {t("revokedNotice")}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.code}`)}
        </p>
      )}
    </form>
  );
}
function AttachSender({
  companyId,
  roleId,
  senderAccountId,
  lockVersion,
  available,
  currentTitle,
}: {
  companyId: string;
  roleId: string;
  senderAccountId: string;
  lockVersion: number;
  available: boolean;
  currentTitle: string | null;
}) {
  const t = useTranslations("Product.Outreach.linkedinConnection");
  const [state, action, pending] = useActionState(
    attachClientLinkedInSenderAction,
    idleClientLinkedInMutationState,
  );
  const [key] = useState(() => crypto.randomUUID());
  const id = useId();
  return (
    <form
      action={action}
      className="flex flex-col gap-2"
      data-outreach-mutation
      aria-busy={pending}
    >
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="senderAccountId" value={senderAccountId} />
      <input type="hidden" name="lockVersion" value={String(lockVersion)} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <Label htmlFor={id}>{t("senderTitle")}</Label>
      <Input
        id={id}
        name="senderTitle"
        defaultValue={currentTitle ?? ""}
        disabled={pending || !available}
      />
      <Button
        type="submit"
        variant="outline"
        disabled={pending || !available || state.status === "success"}
      >
        {currentTitle === null ? t("attach") : t("updateTitle")}
      </Button>
      {state.status === "success" && (
        <p role="status" className="text-sm">
          {t("attached")}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.code}`)}
        </p>
      )}
    </form>
  );
}
function CopyConnectionLink({ path }: { path: string }) {
  const t = useTranslations("Product.Outreach.linkedinConnection");
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  const label = result === "copied" ? t("copied") : t("copyLink");
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(
              new URL(path, location.origin).href,
            );
            setResult("copied");
          } catch {
            setResult("failed");
          }
        }}
      >
        {label}
      </Button>
      {result === "failed" && (
        <p role="status" className="text-sm">
          {t("copiedFailed")}
        </p>
      )}
    </>
  );
}
function SetupCardBody({
  companyId,
  roleId,
  data,
  available,
  onRevoked,
}: {
  companyId: string;
  roleId: string;
  data: ClientLinkedInSetupData;
  available: boolean;
  onRevoked: () => void;
}) {
  const router = useRouter();
  const t = useTranslations("Product.Outreach.linkedinConnection");
  const format = useFormatter();
  const [state, action, pending] = useActionState(
    commandClientLinkedInAction,
    idleClientLinkedInMutationState,
  );
  const [key, setKey] = useState(() => crypto.randomUUID());
  const id = useId();
  const link =
    state.status === "success" && state.token
      ? `/connect/linkedin/${state.token}`
      : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("setupTitle")}</CardTitle>
        <CardDescription>{t("setupDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!available && (
          <p className="text-sm">{t("errors.workspace_unavailable")}</p>
        )}
        {data.status === "unavailable" && (
          <p role="alert" className="text-sm">
            {t("errors.unavailable")}
          </p>
        )}
        <form
          action={action}
          data-outreach-mutation
          aria-busy={pending}
          className="flex flex-col gap-3"
          onChange={() => setKey(crypto.randomUUID())}
        >
          <input type="hidden" name="action" value="invite" />
          <input type="hidden" name="companyId" value={companyId} />
          <input type="hidden" name="roleId" value={roleId} />
          <input type="hidden" name="idempotencyKey" value={key} />
          <Label htmlFor={`${id}-profile`}>{t("expectedProfile")}</Label>
          <Input
            id={`${id}-profile`}
            name="expectedProfileUrl"
            type="url"
            required
            disabled={pending || !available}
          />
          <Label htmlFor={`${id}-title`}>{t("senderTitle")}</Label>
          <Input
            id={`${id}-title`}
            name="senderTitle"
            disabled={pending || !available}
          />
          <Label htmlFor={`${id}-country`}>{t("country")}</Label>
          <Input
            id={`${id}-country`}
            name="proxyCountryCode"
            maxLength={2}
            pattern="[A-Z]{2}"
            required
            disabled={pending || !available}
            aria-describedby={`${id}-country-hint`}
          />
          <p
            id={`${id}-country-hint`}
            className="text-sm text-muted-foreground"
          >
            {t("countryHint")}
          </p>
          <Button
            type="submit"
            disabled={pending || !available || state.status === "success"}
          >
            {t("createLink")}
          </Button>
        </form>
        {state.status === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${state.code}`)}
          </p>
        )}
        {state.status === "error" && (
          <p className="text-sm">{t("recoverLink")}</p>
        )}
        {state.status === "error" && (
          <Button
            type="button"
            variant="outline"
            onClick={() => router.refresh()}
          >
            {t("refreshSetup")}
          </Button>
        )}
        {link && (
          <div className="flex flex-col gap-2">
            <p role="status" className="text-sm">
              {t("createdLink")}
            </p>
            <a href={link} className="text-sm break-all underline">
              {link}
            </a>
            <CopyConnectionLink path={link} />
          </div>
        )}
        {data.status === "ready" &&
          data.view.invitations.map((invitation) => (
            <div
              className="flex flex-col gap-2 rounded-lg border p-3"
              key={invitation.id}
            >
              <p className="text-sm break-all">
                {invitation.expectedProfileUrl}
              </p>
              <p className="text-sm">{t(`status.${invitation.status}`)}</p>
              <p className="text-xs text-muted-foreground">
                {t("expiry", {
                  date: format.dateTime(new Date(invitation.expiresAt), {
                    dateStyle: "medium",
                  }),
                })}
              </p>
              {!terminalInvitationStatuses.includes(invitation.status) && (
                <RevokeInvitation
                  companyId={companyId}
                  roleId={roleId}
                  invitationId={invitation.id}
                  lockVersion={invitation.lockVersion}
                  onRevoked={onRevoked}
                />
              )}
            </div>
          ))}
        {data.status === "ready" &&
          data.view.senders.map((sender) => (
            <div className="rounded-lg border p-3" key={sender.id}>
              <p className="text-sm font-medium">{sender.fullName}</p>
              {data.view.roleSender?.senderAccountId === sender.id && (
                <p className="text-xs text-muted-foreground">
                  {t("assignedToRole")}
                </p>
              )}
              <p className="text-sm break-all">{sender.profileUrl}</p>
              <p className="text-sm">{t(`status.${sender.status}`)}</p>
              <p className="text-xs text-muted-foreground">
                {t("owner", { name: sender.ownerName ?? t("unknownOwner") })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("verified", {
                  date: format.dateTime(new Date(sender.verifiedAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </p>
              <AttachSender
                key={`${data.view.roleSender?.senderAccountId ?? null}:${data.view.roleSender?.lockVersion ?? 0}`}
                currentTitle={
                  data.view.roleSender?.senderAccountId === sender.id
                    ? data.view.roleSender.senderTitle
                    : null
                }
                companyId={companyId}
                roleId={roleId}
                senderAccountId={sender.id}
                lockVersion={data.view.roleSender?.lockVersion ?? 0}
                available={available && sender.status === "connected"}
              />
            </div>
          ))}
        {data.status === "ready" && data.view.hasMore && (
          <p className="text-sm text-muted-foreground">
            {t("historyTruncated")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function ClientLinkedInSetupCard(props: {
  companyId: string;
  roleId: string;
  data: ClientLinkedInSetupData;
  available: boolean;
}) {
  const [generation, setGeneration] = useState(0);
  return (
    <SetupCardBody
      key={generation}
      {...props}
      onRevoked={() => setGeneration((value) => value + 1)}
    />
  );
}
