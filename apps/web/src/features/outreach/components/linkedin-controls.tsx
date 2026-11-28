"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { SendingEnrollmentStatus } from "@provena/domain";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  pauseLinkedInRoleAction,
  stopLinkedInEnrollmentAction,
} from "../linkedin-control-actions";
import {
  idleLinkedInControlState,
  type LinkedInControlActionState,
} from "../linkedin-control-action-state";
import type { LinkedInControlData } from "../linkedin-control-view";

type Target =
  | Readonly<{
      kind: "pause";
      roleId: string;
      generation: number;
      available: boolean;
    }>
  | Readonly<{
      kind: "stop";
      roleId: string;
      enrollmentId: string;
      status: SendingEnrollmentStatus;
      candidateName: string;
    }>;
const errorKeys = {
  invalid: "errors.invalid",
  forbidden: "errors.forbidden",
  not_found: "errors.notFound",
  not_activated: "errors.notActivated",
  conflict: "errors.conflict",
  incomplete: "errors.incomplete",
  unavailable: "errors.unavailable",
} as const;
function ControlDialog({ target }: { target: Target }) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const [open, setOpen] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState(
    async (previous: LinkedInControlActionState, form: FormData) => {
      const result = await (
        target.kind === "pause"
          ? pauseLinkedInRoleAction
          : stopLinkedInEnrollmentAction
      )(previous, form);
      if (result.status === "success") setOpen(false);
      return result;
    },
    idleLinkedInControlState,
  );
  useEffect(() => {
    if (state.status === "success") statusRef.current?.focus();
  }, [state]);
  const allowed =
    target.kind === "pause"
      ? target.available
      : ["pending", "active", "paused"].includes(target.status);
  const stopping = target.kind === "stop" && target.status === "stopping";
  const pauseTarget = target.kind === "pause";
  const resultText =
    state.status === "success"
      ? t(
          state.outcome === "stopped"
            ? "stopped"
            : state.outcome === "stopping"
              ? "stopRequested"
              : "pauseRequested",
        )
      : stopping
        ? t("stopRequested")
        : pauseTarget
          ? t("pauseRequested")
          : t("noAction");
  const triggerText = t(pauseTarget ? "pauseTrigger" : "stopTrigger");
  const titleText = pauseTarget
    ? t("pauseTitle")
    : t("stopTitle", { name: target.candidateName });
  const descriptionText = t(
    pauseTarget ? "pauseDescription" : "stopDescription",
  );
  const submitText = t(
    pending ? "pending" : pauseTarget ? "pauseConfirm" : "stopConfirm",
  );
  if (state.status === "success" || !allowed)
    return (
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm text-muted-foreground focus-visible:outline focus-visible:outline-offset-2"
      >
        {resultText}
      </p>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button type="button" size="sm" variant="outline" />}
      >
        {triggerText}
      </DialogTrigger>
      <DialogContent
        closeDisabled={pending}
        closeLabel={t("close")}
        aria-busy={pending}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{titleText}</DialogTitle>
          <DialogDescription>{descriptionText}</DialogDescription>
        </DialogHeader>
        {state.status === "error" ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t(errorKeys[state.code])}</AlertDescription>
          </Alert>
        ) : null}
        <form action={action} aria-busy={pending} data-outreach-mutation>
          <input type="hidden" name="roleId" value={target.roleId} />
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          {pauseTarget ? (
            <input
              type="hidden"
              name="expectedGeneration"
              value={target.generation}
            />
          ) : (
            <>
              <input
                type="hidden"
                name="enrollmentId"
                value={target.enrollmentId}
              />
              <input
                type="hidden"
                name="expectedStatus"
                value={target.status}
              />
            </>
          )}
          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" />}
              disabled={pending}
            >
              {t("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending} variant="destructive">
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {submitText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function LinkedInRoleControls({
  roleId,
  data,
}: {
  roleId: string;
  data: LinkedInControlData;
}) {
  const t = useTranslations("Product.Outreach.linkedinControls");
  const content =
    data.status !== "ready" ? (
      <Alert role="status">
        <AlertDescription>{t("unavailable")}</AlertDescription>
      </Alert>
    ) : data.view.generation === null ||
      (!data.view.enabled && data.view.pauseKind === null) ? (
      <p className="text-sm text-muted-foreground">{t("notActivated")}</p>
    ) : data.view.pauseKind === "role_archived" ? (
      <p role="status" className="text-sm text-muted-foreground">
        {t("roleInactive")}
      </p>
    ) : (
      <ControlDialog
        key={roleId}
        target={{
          kind: "pause",
          roleId,
          generation: data.view.generation,
          available: data.view.enabled && data.view.pauseKind === null,
        }}
      />
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{t("title")}</h3>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">{content}</CardContent>
    </Card>
  );
}
export function LinkedInEnrollmentStop({
  roleId,
  candidateName,
  enrollmentId,
  status,
}: {
  roleId: string;
  candidateName: string;
  enrollmentId: string;
  status: SendingEnrollmentStatus;
}) {
  return (
    <ControlDialog
      key={enrollmentId}
      target={{ kind: "stop", roleId, candidateName, enrollmentId, status }}
    />
  );
}
