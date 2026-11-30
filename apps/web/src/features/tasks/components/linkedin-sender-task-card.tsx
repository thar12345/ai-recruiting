"use client";

import { useRef, useState, useTransition } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { TriangleAlertIcon, XIcon } from "lucide-react";
import type { LinkedInSenderTask } from "@provena/application";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  dismissLinkedInTaskAction,
  restoreLinkedInTaskAction,
} from "../linkedin-task-actions";
import type { TaskActionState } from "../tasks-state";
import { linkedInTaskDestination, taskAge } from "../tasks-view-model";

/**
 * One LinkedIn sender incident task. It reports the disconnect and points at
 * the one fix, reconnecting; nothing on it sends, clears a hold or changes
 * the incident's owner, and dismissing it leaves the incident unresolved.
 */
export function LinkedInSenderTaskCard({
  task,
  generatedAt,
  onSettled,
}: Readonly<{
  task: LinkedInSenderTask;
  generatedAt: string;
  onSettled: (status: LinkedInSenderTask["status"]) => void;
}>) {
  const t = useTranslations("Product.Tasks");
  const format = useFormatter();
  const router = useRouter();
  const [pending, startMutation] = useTransition();
  const [error, setError] = useState<Extract<
    TaskActionState,
    { status: "error" }
  > | null>(null);
  const commandKey = useRef<string | null>(null);
  const company = task.companyName;
  const sentence = t("linkedin.sentence", { sender: task.senderFullName });
  const roles = format.list(
    task.affectedRoles.map((role) => role.title),
    { type: "conjunction" },
  );
  const scope =
    task.affectedRoles.length === 0
      ? t("linkedin.noRoles", { company })
      : task.affectedRolesTruncated
        ? t("linkedin.rolesMore", { company, roles })
        : t("linkedin.roles", { company, roles });
  const destination = linkedInTaskDestination(task);
  const companyHref = `/companies/${encodeURIComponent(task.companySlug)}#linkedin-senders`;
  const age = taskAge(task.createdAt, generatedAt);

  function mutate() {
    commandKey.current ??= crypto.randomUUID();
    const idempotencyKey = commandKey.current;
    setError(null);
    startMutation(async () => {
      try {
        const result = await (
          task.status === "dismissed"
            ? restoreLinkedInTaskAction
            : dismissLinkedInTaskAction
        )({ taskId: task.id, idempotencyKey });
        if (result.status === "error") {
          setError(result);
          if (result.code !== "unavailable") commandKey.current = null;
        } else {
          commandKey.current = null;
          onSettled(task.status);
          router.refresh();
        }
      } catch {
        setError({ status: "error", code: "unavailable" });
      }
    });
  }

  return (
    <li
      className={
        task.status === "dismissed"
          ? "border-b text-muted-foreground last:border-b-0"
          : "border-b last:border-b-0"
      }
      data-task-mutation
      data-task-source="linkedin"
      aria-busy={pending}
    >
      <div className="flex items-start gap-2 p-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="type-body font-medium">{sentence}</span>
          <span className="type-caption text-muted-foreground">{scope}</span>
          <span className="type-caption">
            {task.viewerRelation === "owner" && task.ownerAuthorized
              ? t("linkedin.ownerYou")
              : t("linkedin.ownerNamed", { name: task.ownerName })}
          </span>
          {task.ownerAuthorized ? null : (
            <p className="flex items-start gap-1.5 type-caption">
              <TriangleAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-warning"
              />
              <span>
                {t("linkedin.needsHandoff", { name: task.ownerName, company })}
              </span>
            </p>
          )}
          <span className="type-caption text-muted-foreground">
            {t("linkedin.truth")}
          </span>
          {destination.kind === "company" ? (
            <span className="type-caption text-muted-foreground">
              {t("linkedin.noRoleExplanation")}
            </span>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {destination.kind === "reconnect" ? (
              <Link
                href={destination.href as Route}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                {destination.roleTitle === null
                  ? t("linkedin.reconnectUnnamed")
                  : t("linkedin.reconnect", { role: destination.roleTitle })}
              </Link>
            ) : (
              <Link
                href={destination.href as Route}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                {t("linkedin.openCompany", { company })}
              </Link>
            )}
            {task.ownerAuthorized || destination.kind === "company" ? null : (
              <Link
                href={companyHref as Route}
                className={buttonVariants({ variant: "link", size: "sm" })}
              >
                {t("linkedin.takeOver")}
              </Link>
            )}
          </div>
        </div>
        <time
          dateTime={task.createdAt}
          title={format.dateTime(new Date(task.createdAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
          className="shrink-0 type-caption text-muted-foreground"
        >
          {t(`age.${age.unit}`, { count: age.count })}
        </time>
        <Button
          variant="ghost"
          size={task.status === "dismissed" ? "sm" : "icon-sm"}
          disabled={pending}
          onClick={mutate}
          aria-label={
            task.status === "dismissed"
              ? t("restoreNamed", { task: sentence })
              : t("dismissNamed", { task: sentence })
          }
        >
          {task.status === "dismissed" ? (
            t("restore")
          ) : (
            <XIcon aria-hidden="true" />
          )}
        </Button>
      </div>
      {error === null ? null : (
        <p role="alert" className="px-4 pb-3 type-body text-destructive">
          {error.code === "work_completed"
            ? t("linkedin.errors.work_completed")
            : t(`errors.${error.code}`)}
        </p>
      )}
    </li>
  );
}
