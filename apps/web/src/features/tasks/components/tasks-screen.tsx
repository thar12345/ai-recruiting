"use client";

import { useRef, useState, useTransition } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { ChevronDownIcon, CopyIcon, XIcon } from "lucide-react";
import type { SlackOperatorTask } from "@provena/application";

import { PageHeader } from "@/components/product/page-header";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { dismissTaskAction, restoreTaskAction } from "../tasks-actions";
import type {
  TaskActionState,
  TaskRowState,
  TasksPageState,
} from "../tasks-state";
import { bookingProviderLabelKeys } from "@/features/booking-sync/booking-sync-view";

import {
  taskAge,
  taskBookingProvider,
  taskDestination,
  taskReasonKey,
} from "../tasks-view-model";
import { LinkedInSenderTaskCard } from "./linkedin-sender-task-card";
import { TasksRefresher } from "./tasks-refresher";

function TaskRow({
  task,
  generatedAt,
  onSettled,
}: Readonly<{
  task: SlackOperatorTask;
  generatedAt: string;
  onSettled: (status: SlackOperatorTask["status"]) => void;
}>) {
  const t = useTranslations("Product.Tasks");
  const providers = useTranslations("Product.BookingSync.providers");
  const format = useFormatter();
  const router = useRouter();
  const [pending, startMutation] = useTransition();
  const [error, setError] = useState<Extract<
    TaskActionState,
    { status: "error" }
  > | null>(null);
  const [copyState, setCopyState] = useState<"ready" | "copied" | "failed">(
    "ready",
  );
  const commandKey = useRef<string | null>(null);
  const candidate = task.candidateName ?? t("unknownCandidate");
  const bookingProvider = taskBookingProvider(task);
  const provider =
    bookingProvider === null
      ? null
      : providers(bookingProviderLabelKeys[bookingProvider]);
  const company = task.companyName;
  const reason =
    task.reason === null
      ? null
      : task.reason.charAt(0).toLowerCase() + task.reason.slice(1);
  const sentence =
    task.type === "post_approval_intro"
      ? t("sentences.approved", { company, candidate })
      : task.type === "client_passed"
        ? reason === null
          ? t("sentences.passedWithoutReason", { company, candidate })
          : t("sentences.passed", { company, candidate, reason })
        : task.type === "pending_client_chase"
          ? task.businessDays === null
            ? t("sentences.chaseWithoutAge", { company, candidate })
            : t("sentences.chase", {
                company,
                candidate,
                days: task.businessDays,
              })
          : task.type === "submission_delivery_failed"
            ? t("sentences.delivery", {
                candidate,
                reason: t(`reasons.${taskReasonKey(task.reason)}`),
              })
            : task.type === "booking_ambiguous"
              ? provider === null
                ? t("sentences.bookingAmbiguousUnnamed", { company })
                : t("sentences.bookingAmbiguous", { company, provider })
              : task.type === "candidate_meeting_cancelled"
                ? t("sentences.meetingCancelled", { company, candidate })
                : task.type === "booking_connection_unhealthy"
                  ? provider === null
                    ? t("sentences.bookingUnhealthyUnnamed", { company })
                    : t("sentences.bookingUnhealthy", { company, provider })
                  : task.type === "candidate_not_booked"
                    ? t("sentences.notBooked", { company, candidate })
                    : t("sentences.channel", {
                        company,
                        reason: t(`reasons.${taskReasonKey(task.reason)}`),
                      });
  const age = taskAge(task.createdAt, generatedAt);
  const href = taskDestination(task);
  const manager = task.hiringManagerName?.trim().split(/\s+/u)[0];
  const date =
    task.postedAt === null
      ? null
      : format.dateTime(new Date(task.postedAt), {
          day: "numeric",
          month: "short",
          timeZone: "America/New_York",
        });
  const chase =
    date === null
      ? null
      : manager
        ? t("chase.named", { first: manager, candidate, date })
        : t("chase.unnamed", { candidate, date });

  function mutate() {
    commandKey.current ??= crypto.randomUUID();
    const idempotencyKey = commandKey.current;
    setError(null);
    startMutation(async () => {
      try {
        const result = await (
          task.status === "dismissed" ? restoreTaskAction : dismissTaskAction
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

  async function copy() {
    if (chase === null) return;
    try {
      await navigator.clipboard.writeText(chase);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  const contents = (
    <>
      <span className="type-body font-medium">{sentence}</span>
      <span className="type-caption text-muted-foreground">
        {task.roleTitle === null
          ? company
          : t("roleCompany", { role: task.roleTitle, company })}
      </span>
    </>
  );
  return (
    <li
      className={
        task.status === "dismissed"
          ? "border-b text-muted-foreground last:border-b-0"
          : "border-b last:border-b-0"
      }
      data-task-mutation
      aria-busy={pending}
    >
      <div className="flex items-start gap-2 p-4">
        {href === null ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {contents}
            <span className="type-caption text-muted-foreground">
              {t("linkUnavailable")}
            </span>
          </div>
        ) : (
          <Link
            href={href as Route}
            className="flex min-w-0 flex-1 flex-col gap-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            {...(task.type === "pending_client_chase"
              ? { target: "_blank", rel: "noopener noreferrer" }
              : {})}
          >
            {contents}
          </Link>
        )}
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
          {t(`errors.${error.code}`)}
        </p>
      )}
      {task.type === "pending_client_chase" ? (
        <Collapsible className="px-4 pb-3">
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
            <ChevronDownIcon aria-hidden="true" />
            {t("showChase")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-2 space-y-3 rounded-md bg-muted p-3">
              <p className="type-body whitespace-pre-wrap">
                {chase ?? t("chase.dateUnavailable")}
              </p>
              {chase === null ? null : (
                <Button variant="outline" size="sm" onClick={copy}>
                  <CopyIcon aria-hidden="true" />
                  {copyState === "copied" ? t("copied") : t("copy")}
                </Button>
              )}
              <span role="status" className="type-caption">
                {copyState === "failed"
                  ? t("copyFailed")
                  : copyState === "copied"
                    ? t("copied")
                    : null}
              </span>
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </li>
  );
}

function SourceTaskRow({
  row,
  generatedAt,
  onSettled,
}: Readonly<{
  row: TaskRowState;
  generatedAt: string;
  onSettled: (status: TaskRowState["task"]["status"]) => void;
}>) {
  return row.source === "slack" ? (
    <TaskRow task={row.task} generatedAt={generatedAt} onSettled={onSettled} />
  ) : (
    <LinkedInSenderTaskCard
      task={row.task}
      generatedAt={generatedAt}
      onSettled={onSettled}
    />
  );
}

export function TasksScreen({ state }: Readonly<{ state: TasksPageState }>) {
  const t = useTranslations("Product.Tasks");
  const router = useRouter();
  const heading = useRef<HTMLSpanElement>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  function settled(status: TaskRowState["task"]["status"]) {
    setAnnouncement(t(status === "open" ? "taskDismissed" : "taskRestored"));
    heading.current?.focus();
  }
  const open =
    state.status === "ready"
      ? state.rows.filter((row) => row.task.status === "open")
      : [];
  const dismissed =
    state.status === "ready"
      ? state.rows.filter((row) => row.task.status === "dismissed")
      : [];
  return (
    <section aria-label={t("title")} className="flex min-h-svh flex-col">
      <PageHeader
        title={
          <span ref={heading} tabIndex={-1}>
            {t("title")}
          </span>
        }
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {state.status === "unavailable" ? (
        <section className="space-y-3 p-4 sm:p-6" aria-label={t("unavailable")}>
          <p role="alert" className="type-body">
            {t("unavailable")}
          </p>
          <Button variant="outline" onClick={() => router.refresh()}>
            {t("tryAgain")}
          </Button>
        </section>
      ) : (
        <div className="space-y-6 p-4 sm:p-6">
          <TasksRefresher />
          {state.sources.slack === "unavailable" ? (
            <p role="alert" className="type-body">
              {t("sourceUnavailable.slack")}
            </p>
          ) : null}
          {state.sources.linkedin === "unavailable" ? (
            <p role="alert" className="type-body">
              {t("sourceUnavailable.linkedin")}
            </p>
          ) : null}
          {open.length === 0 ? (
            <div className="space-y-2 py-8">
              <h2 className="type-section-title font-semibold">
                {t("emptyTitle")}
              </h2>
              <p className="type-body text-muted-foreground">
                {state.sources.linkedin === "closed"
                  ? t("emptyDescription")
                  : state.sources.slack === "closed"
                    ? t("emptyDescriptionLinkedIn")
                    : t("emptyDescriptionWithLinkedIn")}
              </p>
            </div>
          ) : (
            <ul
              aria-label={t("openTasks")}
              className="rounded-lg border bg-card"
            >
              {open.map((row) => (
                <SourceTaskRow
                  key={`${row.source}:${row.task.id}`}
                  row={row}
                  generatedAt={state.generatedAt}
                  onSettled={settled}
                />
              ))}
            </ul>
          )}
          {dismissed.length === 0 ? null : (
            <Collapsible>
              <CollapsibleTrigger render={<Button variant="ghost" />}>
                <ChevronDownIcon aria-hidden="true" />
                {t("dismissed", { count: dismissed.length })}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul
                  aria-label={t("dismissed", { count: dismissed.length })}
                  className="mt-2 rounded-lg border bg-card"
                >
                  {dismissed.map((row) => (
                    <SourceTaskRow
                      key={`${row.source}:${row.task.id}`}
                      row={row}
                      generatedAt={state.generatedAt}
                      onSettled={settled}
                    />
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          )}
          {state.truncated ? (
            <p className="type-caption text-muted-foreground">
              {t("truncated")}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
