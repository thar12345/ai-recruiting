"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveRestoreIcon,
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  HistoryIcon,
  InfoIcon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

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
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  archiveSourcingChatThreadAction,
  createSourcingChatThreadAction,
  renameSourcingChatThreadAction,
  restoreSourcingChatThreadAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingThreadActionState,
  type SourcingThreadActionErrorCode,
  type SourcingThreadActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingThreadView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";

const pollIntervalMilliseconds = 2_000;
const maximumPollTicks = 90;

type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

const errorKeys = {
  conflict: "conflict",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-locked": "roleLocked",
  "run-active": "runActive",
  "thread-limit": "threadLimit",
  "turn-in-flight": "turnInFlight",
  unavailable: "unavailable",
} as const satisfies Record<SourcingThreadActionErrorCode, string>;

/** The chat's tab name: its title, or "New chat" until the first message
 * names it. */
export function sourcingThreadLabel(
  t: Translate,
  thread: Readonly<{ title: string | null }>,
): string {
  return thread.title ?? t("threads.untitled");
}

/** `?thread=` for a chat, keeping the Role-wide review-list cursor the Member
 * paged to; every per-run and results query is dropped because it names one
 * chat's run. */
function threadHref(
  roleId: string,
  threadId: string,
  currentSearch: string,
): Route {
  const params = new URLSearchParams();
  params.set("thread", threadId);
  const reviewRunsBefore = new URLSearchParams(currentSearch).get(
    "reviewRunsBefore",
  );
  if (reviewRunsBefore !== null) {
    params.set("reviewRunsBefore", reviewRunsBefore);
  }
  return `/roles/${roleId}/sourcing?${params.toString()}` as Route;
}

function ThreadError({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingThreadActionState;
  t: Translate;
}>) {
  if (state.status !== "error") return null;
  return (
    <Alert id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>
        {t(`threads.error.${errorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

/**
 * One open chat's tab: a link that selects it, a small activity mark while it
 * has a turn or the Role's search in flight, and a menu with Rename and Close
 * chat. Rename edits the tab's own title in place; Close chat confirms in a
 * dialog first, because it archives (nothing is deleted or cancelled).
 */
function ThreadTab({
  href,
  landOnThreadId,
  readOnly,
  roleId,
  searching,
  selected,
  thread,
}: Readonly<{
  href: Route;
  landOnThreadId: string;
  readOnly: boolean;
  roleId: string;
  searching: boolean;
  selected: boolean;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const label = sourcingThreadLabel(t, thread);
  const menuRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const renameErrorId = useId();
  const archiveErrorId = useId();

  const [renameState, renameAction, renamePending] = useActionState(
    async (previous: SourcingThreadActionState, formData: FormData) => {
      const next = await renameSourcingChatThreadAction(previous, formData);
      if (next.status === "success") {
        setRenaming(false);
        queueMicrotask(() => menuRef.current?.focus());
      }
      return next;
    },
    idleSourcingThreadActionState,
  );
  const [archiveState, archiveAction, archivePending] = useActionState(
    archiveSourcingChatThreadAction,
    idleSourcingThreadActionState,
  );

  const busy = thread.hasActiveTurn || searching;
  // The link's name is its full title; work in flight is added to the name, not
  // left to an icon.
  const ariaCurrent = selected ? ("page" as const) : undefined;
  const tone = selected ? "text-foreground" : "text-muted-foreground";
  const tabLabel = thread.hasActiveTurn
    ? t("threads.tabWorking", { title: label })
    : searching
      ? t("threads.tabSearching", { title: label })
      : undefined;

  return (
    <li className="flex shrink-0 flex-col gap-1">
      <div
        className={cn(
          "flex items-center border-b-2 border-transparent",
          selected && "border-primary",
        )}
      >
        {renaming ? (
          <form
            action={renameAction}
            aria-busy={renamePending}
            className="flex items-center gap-1 py-1"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              setRenaming(false);
              queueMicrotask(() => menuRef.current?.focus());
            }}
          >
            <input name="roleId" type="hidden" value={roleId} />
            <input name="threadId" type="hidden" value={thread.id} />
            <input
              name="lockVersion"
              type="hidden"
              value={thread.lockVersion}
            />
            <label className="sr-only" htmlFor={`${renameErrorId}-title`}>
              {t("threads.renameField")}
            </label>
            <Input
              aria-describedby={
                renameState.status === "error" ? renameErrorId : undefined
              }
              aria-invalid={renameState.status === "error"}
              autoFocus
              className="h-7 w-44"
              defaultValue={thread.title ?? ""}
              disabled={renamePending}
              id={`${renameErrorId}-title`}
              maxLength={80}
              name="title"
              placeholder={t("threads.untitled")}
            />
            <Button
              disabled={renamePending}
              size="icon-sm"
              type="submit"
              variant="ghost"
            >
              <CheckIcon aria-hidden="true" />
              <span className="sr-only">{t("threads.renameSave")}</span>
            </Button>
            <Button
              disabled={renamePending}
              onClick={() => {
                setRenaming(false);
                queueMicrotask(() => menuRef.current?.focus());
              }}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" />
              <span className="sr-only">{t("threads.renameCancel")}</span>
            </Button>
          </form>
        ) : (
          <>
            <Link
              aria-current={ariaCurrent}
              aria-label={tabLabel}
              className={cn(
                "flex max-w-56 items-center gap-1.5 rounded-md px-2.5 py-1.5 type-control font-semibold outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                tone,
              )}
              href={href}
            >
              {busy ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              <span className="truncate">{label}</span>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={t("threads.menuLabel", { title: label })}
                    ref={menuRef}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <EllipsisIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-auto min-w-40">
                <DropdownMenuItem
                  disabled={readOnly}
                  onClick={() => setRenaming(true)}
                >
                  {t("threads.rename")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={readOnly}
                  onClick={() => setArchiveOpen(true)}
                >
                  {t("threads.close")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
      {renaming && renameState.status === "error" ? (
        <div id={renameErrorId}>
          <ThreadError
            id={`${renameErrorId}-alert`}
            state={renameState}
            t={t}
          />
        </div>
      ) : null}

      <Dialog onOpenChange={setArchiveOpen} open={archiveOpen}>
        <DialogContent
          closeDisabled={archivePending}
          closeLabel={t("threads.archiveDialog.closeDialog")}
          finalFocus={menuRef}
        >
          <DialogHeader>
            <DialogTitle>
              {t("threads.archiveDialog.title", { title: label })}
            </DialogTitle>
            <DialogDescription>
              {t("threads.archiveDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <ThreadError id={archiveErrorId} state={archiveState} t={t} />
          <DialogFooter>
            <DialogClose
              render={
                <Button
                  disabled={archivePending}
                  type="button"
                  variant="outline"
                />
              }
            >
              {t("threads.archiveDialog.cancel")}
            </DialogClose>
            <form action={archiveAction} className="contents">
              <input name="roleId" type="hidden" value={roleId} />
              <input name="threadId" type="hidden" value={thread.id} />
              <input
                name="landOnThreadId"
                type="hidden"
                value={landOnThreadId}
              />
              <Button disabled={archivePending} type="submit">
                {archivePending
                  ? t("threads.archiveDialog.confirmPending")
                  : t("threads.archiveDialog.confirm")}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

/** The archived chat being viewed, shown as the strip's selected tab so the
 * Member can see where they are; it carries no menu because it is read-only. */
function ArchivedTab({ thread }: Readonly<{ thread: SourcingThreadView }>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <li className="flex shrink-0 items-center border-b-2 border-primary">
      <span
        aria-current="page"
        className="flex max-w-56 items-center gap-1.5 px-2.5 py-1.5 type-control font-semibold text-foreground"
      >
        <span className="truncate">{sourcingThreadLabel(t, thread)}</span>
        <Badge variant="secondary">{t("threads.archivedBadge")}</Badge>
      </span>
    </li>
  );
}

function NewChatButton({
  blockedReason,
  disabled,
  limit,
  roleId,
}: Readonly<{
  blockedReason: SourcingWorkspaceView["threadsBlockedReason"];
  disabled: boolean;
  limit: number;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const errorId = useId();
  const limitId = useId();
  const [state, formAction, pending] = useActionState(
    (previous: SourcingThreadActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return createSourcingChatThreadAction(previous, formData);
    },
    idleSourcingThreadActionState,
  );
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <form action={formAction} aria-busy={pending}>
        <input name="roleId" type="hidden" value={roleId} />
        <Button
          aria-describedby={blockedReason === null ? undefined : limitId}
          disabled={disabled || pending || blockedReason !== null}
          size="sm"
          type="submit"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          {pending ? t("threads.newPending") : t("threads.new")}
        </Button>
      </form>
      {blockedReason === null ? null : (
        <p className="type-caption text-muted-foreground" id={limitId}>
          {t("threads.limitReached", { count: limit })}
        </p>
      )}
      <ThreadError id={errorId} state={state} t={t} />
    </div>
  );
}

function ArchivedChatsMenu({
  archived,
  roleId,
  search,
}: Readonly<{
  archived: readonly SourcingThreadView[];
  roleId: string;
  search: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  if (archived.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button size="sm" type="button" variant="ghost" />}
      >
        <HistoryIcon aria-hidden="true" data-icon="inline-start" />
        {t("threads.archivedMenu", { count: archived.length })}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {t("threads.archivedMenuHeading")}
          </DropdownMenuLabel>
          {archived.map((thread) => (
            <DropdownMenuItem
              key={thread.id}
              render={<Link href={threadHref(roleId, thread.id, search)} />}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">
                  {sourcingThreadLabel(t, thread)}
                </span>
                {thread.archivedAt === null ? null : (
                  <span className="type-caption text-muted-foreground">
                    {t("threads.archivedOn", {
                      date: format.dateTime(
                        new Date(thread.archivedAt),
                        "shortDate",
                      ),
                    })}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ArchivedBanner({
  roleArchived,
  roleId,
  thread,
}: Readonly<{
  roleArchived: boolean;
  roleId: string;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const errorId = useId();
  const [state, formAction, pending] = useActionState(
    restoreSourcingChatThreadAction,
    idleSourcingThreadActionState,
  );
  return (
    <div className="flex flex-col gap-2">
      <Alert role="status" variant="info">
        <InfoIcon aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {t("threads.archivedBanner", {
              title: sourcingThreadLabel(t, thread),
            })}
          </span>
          <form action={formAction} aria-busy={pending}>
            <input name="roleId" type="hidden" value={roleId} />
            <input name="threadId" type="hidden" value={thread.id} />
            <Button
              disabled={pending || roleArchived}
              size="sm"
              type="submit"
              variant="outline"
            >
              <ArchiveRestoreIcon aria-hidden="true" data-icon="inline-start" />
              {pending ? t("threads.restorePending") : t("threads.restore")}
            </Button>
          </form>
        </AlertDescription>
      </Alert>
      <ThreadError id={errorId} state={state} t={t} />
    </div>
  );
}

/**
 * The Sourcing tab's chat strip: one tab per open chat, New chat, and the
 * archived chats. It is navigation, not in-page panels: the selected chat is
 * the URL's `?thread=`, so it survives reload and Back/Forward and the page
 * below is server-rendered for it.
 */
export function SourcingThreads({
  roleArchived,
  view,
}: Readonly<{ roleArchived: boolean; view: SourcingWorkspaceView }>) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const [dismissedNoticeFor, setDismissedNoticeFor] = useState<string | null>(
    null,
  );

  const openThreads = view.threads.filter(
    (thread) => thread.archivedAt === null,
  );
  const archivedThreads = view.threads
    .filter((thread) => thread.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  const viewedArchived = view.threadArchived
    ? (view.threads.find((thread) => thread.id === view.threadId) ?? null)
    : null;
  const viewedIndex = openThreads.findIndex(
    (thread) => thread.id === view.threadId,
  );

  // Closing a tab lands on a neighbour, as a browser does; closing a tab that
  // is not the one being viewed stays where the Member is.
  function landOnAfterClosing(threadId: string): string {
    if (threadId !== view.threadId) return view.threadId ?? "";
    const neighbour =
      openThreads[viewedIndex + 1] ?? openThreads[viewedIndex - 1] ?? null;
    return neighbour?.id ?? "";
  }

  // The viewed chat's own poller (its turn, the Role's search) refreshes the
  // whole route, strip included. Only a turn running in a chat that is not in
  // view needs the strip to look for itself.
  const otherChatBusy = openThreads.some(
    (thread) => thread.hasActiveTurn && thread.id !== view.threadId,
  );
  const viewedChatBusy = view.hasActiveTurn || view.runActive;
  useEffect(() => {
    if (!otherChatBusy || viewedChatBusy) return;

    let ticks = 0;
    const refreshIfVisible = () => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > maximumPollTicks) return;
      router.refresh();
    };
    const timer = setInterval(refreshIfVisible, pollIntervalMilliseconds);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [otherChatBusy, viewedChatBusy, router]);

  const noticeVisible =
    view.threadNotFound && dismissedNoticeFor !== view.threadId;

  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="sourcing-threads">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <nav
          aria-label={t("threads.navLabel")}
          className="max-w-full min-w-0 flex-1"
        >
          <ul className="flex min-w-0 items-start gap-1 overflow-x-auto pb-1">
            {openThreads.map((thread) => (
              <ThreadTab
                href={threadHref(view.roleId, thread.id, search)}
                key={thread.id}
                landOnThreadId={landOnAfterClosing(thread.id)}
                readOnly={roleArchived}
                roleId={view.roleId}
                searching={view.activeRun?.strategyId === thread.id}
                selected={thread.id === view.threadId}
                thread={thread}
              />
            ))}
            {viewedArchived === null ? null : (
              <ArchivedTab thread={viewedArchived} />
            )}
          </ul>
        </nav>
        <div className="flex shrink-0 flex-wrap items-start gap-1">
          <ArchivedChatsMenu
            archived={archivedThreads}
            roleId={view.roleId}
            search={search}
          />
          <NewChatButton
            blockedReason={view.threadsBlockedReason}
            disabled={roleArchived}
            limit={view.threadLimit}
            roleId={view.roleId}
          />
        </div>
      </div>

      {noticeVisible ? (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription className="flex items-start justify-between gap-2">
            <span>{t("threads.notFound")}</span>
            <Button
              onClick={() => setDismissedNoticeFor(view.threadId)}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" />
              <span className="sr-only">{t("threads.dismissNotice")}</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {viewedArchived === null ? null : (
        <ArchivedBanner
          roleArchived={roleArchived}
          roleId={view.roleId}
          thread={viewedArchived}
        />
      )}
    </div>
  );
}
