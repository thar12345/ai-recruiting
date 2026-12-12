"use client";

import { useActionState, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ArchiveIcon, CircleAlertIcon, CircleCheckBigIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
import { archiveRoleAction } from "@/features/roles/role-archive-actions";
import {
  idleRoleArchiveActionState,
  type RoleArchiveActionErrorCode,
  type RoleArchiveActionState,
} from "@/features/roles/role-archive-action-state";

const errorKeys = {
  linkedin_control_incomplete: "linkedinControlIncomplete",
  intro_send_in_flight: "introSendInFlight",
  invalid: "invalid",
  not_found: "notFound",
  outreach_in_flight: "outreachInFlight",
  unavailable: "unavailable",
} as const satisfies Record<RoleArchiveActionErrorCode, string>;

/**
 * Archiving is permanent and releases the Role's mailboxes, so the button only
 * opens a confirmation. The dialog hands focus back to the button when it
 * closes, and a refusal from an earlier attempt is not shown on reopening.
 */
export function ArchiveRoleCard({ roleId }: Readonly<{ roleId: string }>) {
  const t = useTranslations("Product.Role.overview.archive");
  const [open, setOpen] = useState(false);
  const [seenState, setSeenState] = useState<RoleArchiveActionState>(
    idleRoleArchiveActionState,
  );
  const errorId = useId();
  const [state, formAction, pending] = useActionState(
    archiveRoleAction,
    idleRoleArchiveActionState,
  );
  const error = state.status === "error" && state !== seenState ? state : null;
  // The archive is stored once the action succeeds. Normally the refreshed
  // Overview removes this card; if the refresh did not arrive, the dialog still
  // closes and the stored result is announced here.
  const archived = state.status === "success";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent aria-live="polite" role="status">
        {archived ? (
          <Alert role="presentation" variant="success">
            <CircleCheckBigIcon aria-hidden="true" />
            <AlertDescription>{t("success")}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter>
        <Dialog
          onOpenChange={(next) => {
            if (pending) return;
            if (next) setSeenState(state);
            setOpen(next);
          }}
          open={open && !archived}
        >
          <DialogTrigger
            disabled={archived}
            render={<Button type="button" variant="destructive" />}
          >
            <ArchiveIcon aria-hidden="true" data-icon="inline-start" />
            {t("action")}
          </DialogTrigger>
          <DialogContent
            closeDisabled={pending}
            closeLabel={t("dialog.closeDialog")}
          >
            <DialogHeader>
              <DialogTitle>{t("dialog.title")}</DialogTitle>
              <DialogDescription>{t("dialog.description")}</DialogDescription>
            </DialogHeader>
            {error === null ? null : (
              <Alert id={errorId} role="alert" variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>
                  {t(`errors.${errorKeys[error.code]}`)}
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <DialogClose
                render={
                  <Button disabled={pending} type="button" variant="outline" />
                }
              >
                {t("dialog.cancel")}
              </DialogClose>
              <form action={formAction} className="contents">
                <input name="roleId" type="hidden" value={roleId} />
                <Button
                  aria-describedby={error === null ? undefined : errorId}
                  disabled={pending}
                  type="submit"
                  variant="destructive"
                >
                  {pending ? t("dialog.confirmPending") : t("dialog.confirm")}
                </Button>
              </form>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardFooter>
    </Card>
  );
}
