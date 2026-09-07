"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  addMemberAction,
  revokeMemberAction,
} from "@/features/settings/member-actions";
import {
  initialMemberMutationState,
  type MemberMutationState,
} from "@/features/settings/member-action-state";

export type SettingsMember = Readonly<{
  avatarUrl: string | null;
  displayName: string | null;
  email: string;
  id: string;
  initials: string;
  lockVersion: string;
}>;

type MemberMutationKind = "add" | "revoke";

type MemberAllowlistProps = Readonly<{
  currentMemberId: string;
  members: readonly SettingsMember[];
}>;

function RemoveMemberButton({
  buttonRef,
  email,
  mutationPending,
}: Readonly<{
  buttonRef: (element: HTMLButtonElement | null) => void;
  email: string;
  mutationPending: boolean;
}>) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Settings");
  const { pending } = useFormStatus();

  return (
    <Button
      ref={buttonRef}
      type="submit"
      variant="destructive"
      className="h-auto min-h-7 max-w-full min-w-0 wrap-anywhere whitespace-normal"
      size="sm"
      disabled={mutationPending || pending}
      aria-label={
        pending
          ? t("members.removePendingLabel", { email })
          : t("members.removeLabel", { email })
      }
    >
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("members.removePending") : common("remove")}
    </Button>
  );
}

function MutationFeedback({
  id,
  state,
}: Readonly<{ id: string; state: MemberMutationState }>) {
  const t = useTranslations("Product.Settings");
  if (state.status === "idle") return null;

  const success = state.status === "success";
  let message: string;
  switch (state.code) {
    case "added":
      message = t("members.feedback.added");
      break;
    case "already-active":
      message = t("members.feedback.alreadyActive");
      break;
    case "reactivated":
      message = t("members.feedback.reactivated");
      break;
    case "revoked":
      message = t("members.feedback.revoked");
      break;
    case "conflict":
      message = t("members.feedback.conflict");
      break;
    case "invalid-email":
      message = t("members.feedback.invalidEmail");
      break;
    case "last-active":
      message = t("members.feedback.lastActive");
      break;
    case "unavailable":
      message = t("members.feedback.unavailable");
      break;
  }
  return (
    <Alert
      id={id}
      variant={success ? "success" : "destructive"}
      role={success ? "status" : "alert"}
      aria-live={success ? "polite" : "assertive"}
    >
      {success ? <CheckCircle2Icon /> : <CircleAlertIcon />}
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function MemberRows({
  currentMemberId,
  members,
  onRevoke,
  pending,
  registerRemoveButton,
  revokeAction,
}: Readonly<{
  currentMemberId: string;
  members: readonly SettingsMember[];
  onRevoke: (memberId: string) => void;
  pending: boolean;
  registerRemoveButton: (
    memberId: string,
    element: HTMLButtonElement | null,
  ) => void;
  revokeAction: (payload: FormData) => void;
}>) {
  const t = useTranslations("Product.Settings");

  if (members.length === 0) {
    return (
      <Empty className="min-h-36 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UsersIcon />
          </EmptyMedia>
          <EmptyTitle>{t("members.empty.title")}</EmptyTitle>
          <EmptyDescription>{t("members.empty.description")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {members.map((member) => {
        const current = member.id === currentMemberId;
        return (
          <li
            key={member.id}
            className="flex min-w-0 flex-col items-start gap-3 rounded-lg bg-muted/50 p-3 @md/member-allowlist:flex-row @md/member-allowlist:flex-wrap @md/member-allowlist:items-center"
          >
            <Avatar aria-hidden="true">
              {member.avatarUrl === null ? null : (
                <AvatarImage
                  src={member.avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                />
              )}
              <AvatarFallback>{member.initials}</AvatarFallback>
            </Avatar>
            <div className="flex w-full min-w-0 flex-1 flex-col gap-0.5 @md/member-allowlist:w-auto">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate font-medium">
                  {member.displayName ?? member.email}
                </span>
                {current ? (
                  <Badge
                    variant="outline"
                    className="h-auto min-h-5 max-w-full min-w-0 whitespace-normal"
                  >
                    {t("members.current")}
                  </Badge>
                ) : null}
              </div>
              {member.displayName === null ? null : (
                <span className="truncate text-xs text-muted-foreground">
                  {member.email}
                </span>
              )}
            </div>
            <form
              className="max-w-full min-w-0"
              action={revokeAction}
              onSubmit={() => onRevoke(member.id)}
            >
              <input type="hidden" name="memberId" value={member.id} />
              <input
                type="hidden"
                name="lockVersion"
                value={member.lockVersion}
              />
              <RemoveMemberButton
                buttonRef={(element) =>
                  registerRemoveButton(member.id, element)
                }
                email={member.email}
                mutationPending={pending}
              />
            </form>
          </li>
        );
      })}
    </ul>
  );
}

export function MemberAllowlist({
  currentMemberId,
  members,
}: MemberAllowlistProps) {
  const t = useTranslations("Product.Settings");
  const [addState, addAction, addPending] = useActionState(
    addMemberAction,
    initialMemberMutationState,
  );
  const [revokeState, revokeAction, revokePending] = useActionState(
    revokeMemberAction,
    initialMemberMutationState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const submittedRevokeMemberId = useRef<string | null>(null);
  const [latestMutation, setLatestMutation] =
    useState<MemberMutationKind | null>(null);
  const addFeedbackId = useId();
  const revokeFeedbackId = useId();
  const mutationPending = addPending || revokePending;
  const effectiveLatestMutation =
    latestMutation ??
    (revokeState.status !== "idle"
      ? "revoke"
      : addState.status !== "idle"
        ? "add"
        : null);
  const visibleAddState =
    mutationPending || effectiveLatestMutation !== "add"
      ? initialMemberMutationState
      : addState;
  const visibleRevokeState =
    mutationPending || effectiveLatestMutation !== "revoke"
      ? initialMemberMutationState
      : revokeState;
  const recordSubmittedAdd = useCallback(() => {
    setLatestMutation("add");
  }, []);
  const recordSubmittedRevoke = useCallback((memberId: string) => {
    submittedRevokeMemberId.current = memberId;
    setLatestMutation("revoke");
  }, []);
  const registerRemoveButton = useCallback(
    (memberId: string, element: HTMLButtonElement | null) => {
      if (element === null) removeButtonRefs.current.delete(memberId);
      else removeButtonRefs.current.set(memberId, element);
    },
    [],
  );

  useEffect(() => {
    if (addState.status === "success") formRef.current?.reset();
  }, [addState]);

  useEffect(() => {
    const revokedMemberId = submittedRevokeMemberId.current;
    if (
      revokedMemberId === null ||
      revokePending ||
      revokeState.status === "idle"
    )
      return;

    const rowRemains = members.some((member) => member.id === revokedMemberId);
    if (
      rowRemains &&
      revokeState.status === "success" &&
      revokeState.code === "revoked"
    )
      return;

    submittedRevokeMemberId.current = null;
    if (rowRemains) removeButtonRefs.current.get(revokedMemberId)?.focus();
    else emailInputRef.current?.focus();
  }, [members, revokePending, revokeState]);

  return (
    <div className="@container/member-allowlist flex min-w-0 flex-col gap-4">
      <MemberRows
        currentMemberId={currentMemberId}
        members={members}
        onRevoke={recordSubmittedRevoke}
        pending={mutationPending}
        registerRemoveButton={registerRemoveButton}
        revokeAction={revokeAction}
      />
      <MutationFeedback id={revokeFeedbackId} state={visibleRevokeState} />
      {revokePending ? (
        <span className="sr-only" role="status" aria-live="polite">
          {t("members.removePending")}
        </span>
      ) : null}
      <Separator />
      <form
        ref={formRef}
        action={addAction}
        onSubmit={recordSubmittedAdd}
        noValidate
        className="flex min-w-0 flex-col gap-3 @lg/member-allowlist:flex-row @lg/member-allowlist:items-end"
      >
        <FieldGroup className="min-w-0 flex-1 gap-2">
          <Field
            data-invalid={
              visibleAddState.status === "error" &&
              visibleAddState.code === "invalid-email"
            }
          >
            <FieldLabel htmlFor="member-email">
              {t("members.form.email")}
            </FieldLabel>
            <Input
              id="member-email"
              ref={emailInputRef}
              name="email"
              type="email"
              autoComplete="email"
              placeholder={t("members.form.placeholder")}
              required
              disabled={mutationPending}
              aria-describedby={
                visibleAddState.status === "idle" ? undefined : addFeedbackId
              }
              aria-invalid={
                visibleAddState.status === "error" &&
                visibleAddState.code === "invalid-email"
              }
            />
            {visibleAddState.status === "error" &&
            visibleAddState.code === "invalid-email" ? (
              <FieldError id={addFeedbackId}>
                {t("members.feedback.invalidEmail")}
              </FieldError>
            ) : null}
          </Field>
        </FieldGroup>
        <Button
          type="submit"
          disabled={mutationPending}
          className="h-auto min-h-8 max-w-full min-w-0 whitespace-normal"
        >
          <PlusIcon data-icon="inline-start" />
          <span className="min-w-0 wrap-anywhere">
            {addPending ? t("members.form.pending") : t("members.form.submit")}
          </span>
        </Button>
      </form>
      {visibleAddState.status === "error" &&
      visibleAddState.code === "invalid-email" ? null : (
        <MutationFeedback id={addFeedbackId} state={visibleAddState} />
      )}
    </div>
  );
}
