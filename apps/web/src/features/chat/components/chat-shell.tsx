"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronRightIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  PencilIcon,
  SquarePenIcon,
} from "lucide-react";

import { AccountMenu } from "@/components/product/account-menu";
import { ProvenaMark } from "@/components/product/provena-mark";
import { useNavigationBadges } from "@/components/product/use-navigation-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import type { EnvironmentAccent } from "@/design-system/environment-accent";
import type { ChatRecentItem } from "@/features/chat/chat-shell-data";
import {
  chatDetailsQueryKey,
  toSidebarChat,
  unreadSignature,
  withViewed,
  type SidebarChat,
} from "@/features/chat/chat-shell-view-model";
import {
  useChatList,
  type ChatListCursor,
} from "@/features/chat/use-chat-list";
import { useViewedChats } from "@/features/chat/use-viewed-chats";
import type { AccountMenuMember } from "@/components/product/account-menu";
import { cn } from "@/lib/utils";

export type ChatShellProps = Readonly<{
  children: ReactNode;
  /** Staging and local show a badge with the brand; production shows none. */
  environment?: EnvironmentAccent | undefined;
  hasMoreRecent: boolean;
  member: AccountMenuMember;
  /** Where the next page of recent chats starts, when there is one. */
  recentCursor: ChatListCursor | null;
  /** Null when the recent chats could not be read. */
  recent: readonly ChatRecentItem[] | null;
  tasksEnabled: boolean;
  tasksOpen?: number | null;
  tasksReadAt?: number;
  triageEnabled: boolean;
  triageUnread?: number | null;
  triageReadAt?: number;
}>;

const moreItems = [
  { href: "/triage", labelKey: "triage", gate: "triageEnabled" },
  { href: "/companies", labelKey: "companies", gate: null },
  { href: "/roles", labelKey: "roles", gate: null },
  { href: "/tasks", labelKey: "tasks", gate: "tasksEnabled" },
  { href: "/settings", labelKey: "settings", gate: null },
] as const;
const betaItems = [
  { href: "/beta/autonomous-sourcing", labelKey: "autonomousSourcing" },
  { href: "/beta/market-signals", labelKey: "marketSignals" },
] as const;
const currentPageAriaValue = "page";
const currentLocationAriaValue = "location";

function isCurrentSection(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

const listViews = ["recent", "archived"] as const;

function viewVariant(selected: boolean) {
  return selected ? "secondary" : "ghost";
}

function titleClass(unread: boolean): string {
  return unread
    ? "truncate type-reading font-semibold"
    : "truncate type-reading";
}

function ChatRowMenu({
  archived,
  chat,
  onChoose,
}: Readonly<{
  archived: boolean;
  chat: SidebarChat;
  onChoose: () => void;
}>) {
  const t = useTranslations("Product.Chat.shell");
  const label = t("sidebar.chatActions", {
    title: chat.title ?? t("sidebar.untitled"),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuAction
            aria-label={label}
            className="right-1 size-7"
            type="button"
          />
        }
      >
        <EllipsisIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={label} className="min-w-36">
        <DropdownMenuGroup>
          <DropdownMenuItem
            render={
              <Link
                href={`${chat.href}?${chatDetailsQueryKey}=rename`}
                onClick={onChoose}
                prefetch={false}
                scroll={false}
              />
            }
          >
            <PencilIcon aria-hidden="true" />
            {t("details.rename.title")}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <Link
                href={`${chat.href}?${chatDetailsQueryKey}=archive`}
                onClick={onChoose}
                prefetch={false}
                scroll={false}
              />
            }
          >
            {archived ? (
              <ArchiveRestoreIcon aria-hidden="true" />
            ) : (
              <ArchiveIcon aria-hidden="true" />
            )}
            {archived
              ? t("details.archive.restore")
              : t("details.archive.archive")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChatList({
  chats,
  list,
  pathname,
  recentUnavailable,
}: Readonly<{
  chats: readonly SidebarChat[];
  list: ReturnType<typeof useChatList>;
  pathname: string;
  recentUnavailable: boolean;
}>) {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const { isMobile, setOpenMobile } = useSidebar();
  const unavailable =
    list.view === "recent" && !list.searchActive && recentUnavailable;
  const searchId = "chat-search";

  function closeMobile() {
    if (isMobile) setOpenMobile(false);
  }

  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent className="flex flex-col gap-2">
          <label className="sr-only" htmlFor={searchId}>
            {t("searchLabel")}
          </label>
          <Input
            aria-describedby={`${searchId}-hint`}
            className="h-10"
            id={searchId}
            maxLength={200}
            onChange={(event) => list.setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            type="search"
            typography="reading"
            value={list.query}
          />
          <p className="sr-only" id={`${searchId}-hint`}>
            {t("searchHint")}
          </p>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup aria-label={t("chatsLabel")} className="gap-2" role="group">
        <SidebarGroupLabel
          render={<div role="group" aria-label={t("viewLabel")} />}
          className="gap-1 md:h-auto md:min-h-8 md:flex-wrap"
        >
          {listViews.map((view) => (
            <Button
              aria-pressed={list.view === view}
              className="h-8 px-2"
              key={view}
              onClick={() => list.setView(view)}
              size="xs"
              type="button"
              variant={viewVariant(list.view === view)}
            >
              <span className="type-reading">{t(view)}</span>
            </Button>
          ))}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          {unavailable ? (
            <p className="px-2 py-1.5 type-body text-sidebar-foreground">
              {t("recentUnavailable")}
            </p>
          ) : list.failed ? (
            <p
              className="px-2 py-1.5 type-body text-sidebar-foreground"
              role="status"
            >
              {t("listFailed")}
            </p>
          ) : list.loading ? (
            <p
              className="px-2 py-1.5 type-body text-sidebar-foreground"
              role="status"
            >
              {t("searching")}
            </p>
          ) : chats.length === 0 ? (
            <p
              className="px-2 py-1.5 type-body text-sidebar-foreground"
              role="status"
            >
              {list.searchActive
                ? t("searchEmpty")
                : list.view === "archived"
                  ? t("archivedEmpty")
                  : t("recentEmpty")}
            </p>
          ) : (
            <SidebarMenu>
              {chats.map((chat) => (
                <SidebarMenuItem key={chat.id}>
                  <SidebarMenuButton
                    className="h-10 group-has-data-[sidebar=menu-action]/menu-item:pr-10"
                    isActive={pathname === chat.href}
                    render={<Link href={chat.href} onClick={closeMobile} />}
                  >
                    <span className={titleClass(chat.unread)}>
                      {chat.title ?? t("untitled")}
                    </span>
                    {chat.unread ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="ml-auto size-2 shrink-0 rounded-full bg-primary"
                        />
                        <span className="sr-only">{t("unread")}</span>
                      </>
                    ) : null}
                    {chat.running ? (
                      <>
                        <LoaderCircleIcon
                          aria-hidden="true"
                          className="ml-auto size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                        />
                        <span className="sr-only">{t("answering")}</span>
                      </>
                    ) : null}
                  </SidebarMenuButton>
                  <ChatRowMenu
                    archived={list.view === "archived"}
                    chat={chat}
                    onChoose={closeMobile}
                  />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          )}
          {list.hasMore ? (
            <Button
              className="mt-1 w-full justify-start"
              disabled={list.loadingMore}
              onClick={() => void list.loadMore()}
              size="sm"
              type="button"
              variant="ghost"
            >
              <span className="type-body">
                {list.loadingMore ? t("loadingMore") : t("loadMore")}
              </span>
            </Button>
          ) : null}
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );
}

function MoreMenu({
  items,
  onOpenChange,
  open,
  pathname,
  tasksOpen,
  triageUnread,
}: Readonly<{
  items: readonly (typeof moreItems)[number][];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  pathname: string;
  tasksOpen: number | null;
  triageUnread: number | null;
}>) {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const shell = useTranslations("Product.Shell");
  const format = useFormatter();
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarGroup>
      <Collapsible
        className="group/more"
        open={open}
        onOpenChange={onOpenChange}
      >
        <CollapsibleTrigger render={<SidebarMenuButton className="h-10" />}>
          <ChevronRightIcon
            aria-hidden="true"
            className="transition-transform group-data-open/more:rotate-90 motion-reduce:transition-none"
          />
          <span className="type-reading">{t("moreLabel")}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <nav aria-label={t("moreNavigationLabel")}>
            <SidebarMenuSub className="@max-[10rem]/chat-sidebar:mx-0 @max-[10rem]/chat-sidebar:px-0">
              {items.map((item) => {
                const isActive = isCurrentSection(pathname, item.href);
                const current =
                  pathname === item.href
                    ? currentPageAriaValue
                    : isActive
                      ? currentLocationAriaValue
                      : undefined;
                const count =
                  item.href === "/triage"
                    ? triageUnread
                    : item.href === "/tasks"
                      ? tasksOpen
                      : null;
                const badge = count !== null && count > 0 ? count : null;
                const label =
                  badge === null
                    ? undefined
                    : item.href === "/tasks"
                      ? shell("tasksOpen", { count: badge })
                      : shell("triageUnread", { count: badge });

                return (
                  <SidebarMenuSubItem key={item.href}>
                    <SidebarMenuSubButton
                      className={cn(
                        "h-9 @max-[10rem]/chat-sidebar:h-auto @max-[10rem]/chat-sidebar:min-h-9 @max-[10rem]/chat-sidebar:px-1",
                        {
                          "pr-12 @max-[10rem]/chat-sidebar:pr-8":
                            badge !== null,
                        },
                      )}
                      isActive={isActive}
                      render={
                        <Link
                          aria-current={current}
                          aria-label={label}
                          href={item.href}
                          onClick={() => {
                            if (isMobile) setOpenMobile(false);
                          }}
                        />
                      }
                    >
                      <span className="type-reading">
                        <span className="@max-[10rem]/chat-sidebar:wrap-anywhere @max-[10rem]/chat-sidebar:whitespace-normal">
                          {shell(item.labelKey)}
                        </span>
                      </span>
                    </SidebarMenuSubButton>
                    {badge === null ? null : (
                      <SidebarMenuBadge
                        aria-hidden="true"
                        className="top-1/2 -translate-y-1/2"
                        variant="primary"
                      >
                        {format.number(badge)}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuSubItem>
                );
              })}
            </SidebarMenuSub>
          </nav>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  );
}

function BetaMenu({ pathname }: Readonly<{ pathname: string }>) {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const shell = useTranslations("Product.Shell");
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t("betaLabel")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <nav aria-label={t("betaNavigationLabel")}>
          <SidebarMenu>
            {betaItems.map((item) => {
              const isActive = isCurrentSection(pathname, item.href);
              const current =
                pathname === item.href
                  ? currentPageAriaValue
                  : isActive
                    ? currentLocationAriaValue
                    : undefined;

              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    className="h-9 @max-[10rem]/chat-sidebar:h-auto @max-[10rem]/chat-sidebar:min-h-9 @max-[10rem]/chat-sidebar:px-1"
                    isActive={isActive}
                    render={
                      <Link
                        aria-current={current}
                        href={item.href}
                        onClick={() => {
                          if (isMobile) setOpenMobile(false);
                        }}
                      />
                    }
                  >
                    <span className="type-reading @max-[10rem]/chat-sidebar:wrap-anywhere @max-[10rem]/chat-sidebar:whitespace-normal">
                      {shell(item.labelKey)}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </nav>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function NewChatLink() {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              className="h-10 @max-[10rem]/chat-sidebar:gap-1 @max-[10rem]/chat-sidebar:px-1"
              render={
                <Link
                  href="/chat"
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                />
              }
            >
              <SquarePenIcon aria-hidden="true" />
              <span className="type-reading">{t("newChat")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/** Names a non-production deployment so nobody mistakes it for production. */
function EnvironmentBadge({
  className,
  environment,
}: Readonly<{
  className?: string;
  environment: EnvironmentAccent | undefined;
}>) {
  const t = useTranslations("Product.Shell.environment");

  if (environment !== "local" && environment !== "staging") return null;

  // The space keeps the brand's accessible name two words, "Provena OS Staging";
  // flex layout ignores it visually.
  return (
    <>
      {" "}
      <Badge className={className} data-slot="environment-badge">
        {environment === "local" ? t("local") : t("staging")}
      </Badge>
    </>
  );
}

function BrandLink({
  environment,
}: Readonly<{ environment: EnvironmentAccent | undefined }>) {
  const t = useTranslations("Product.Shell");
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Link
      href="/chat"
      className="flex min-h-10 items-start gap-2 rounded-lg px-2 py-1.5 font-display type-brand-title font-normal tracking-tight text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring @max-[10rem]/chat-sidebar:px-1"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
    >
      <ProvenaMark className="size-6" surface="sidebar" />
      <span className="flex min-w-0 flex-col items-start gap-1">
        <span className="@max-[10rem]/chat-sidebar:wrap-anywhere">
          {t("appName")}
        </span>
        <EnvironmentBadge
          className="bg-sidebar-primary text-sidebar-primary-foreground"
          environment={environment}
        />
      </span>
    </Link>
  );
}

/** The persistent workspace frame, including the sidebar drawer on phones. */
export function ChatShell({
  children,
  environment,
  hasMoreRecent,
  member,
  recent,
  recentCursor,
  tasksEnabled,
  tasksOpen = null,
  tasksReadAt = 0,
  triageEnabled,
  triageUnread = null,
  triageReadAt = 0,
}: ChatShellProps) {
  const t = useTranslations("Product.Shell");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const gates = { tasksEnabled, triageEnabled };
  const items = moreItems.filter(({ gate }) => gate === null || gates[gate]);
  const [moreOpen, setMoreOpen] = useState(() =>
    items.some(({ href }) => isCurrentSection(pathname, href)),
  );
  const badges = useNavigationBadges(pathname, gates, {
    tasksOpen,
    tasksReadAt,
    triageUnread,
    triageReadAt,
  });
  const list = useChatList({
    initial: recent ?? [],
    initialCursor: recentCursor,
    initialHasMore: hasMoreRecent,
    refreshKey: isCurrentSection(pathname, "/chat")
      ? searchParams?.get(chatDetailsQueryKey)
      : null,
  });
  const viewedChats = useViewedChats(pathname, unreadSignature(recent));
  const chats = withViewed(list.items.map(toSidebarChat), viewedChats);

  return (
    <SidebarProvider className="[--sidebar-width:min(14rem,30vw)]">
      <Sidebar
        className="@container/chat-sidebar"
        collapsible="offcanvas"
        mobileCloseLabel={t("mobile.close")}
        mobileDescription={t("mobile.description")}
        mobileTitle={t("mobile.title")}
      >
        <SidebarHeader className="px-3 pt-3 pb-2 @max-[10rem]/chat-sidebar:px-2">
          <BrandLink environment={environment} />
        </SidebarHeader>
        <SidebarContent>
          <NewChatLink />
          <ChatList
            chats={chats}
            list={list}
            pathname={pathname}
            recentUnavailable={recent === null}
          />
          <MoreMenu
            items={items}
            onOpenChange={setMoreOpen}
            open={moreOpen}
            pathname={pathname}
            {...badges}
          />
          <BetaMenu pathname={pathname} />
        </SidebarContent>
        <SidebarFooter className="p-2">
          <AccountMenu labelTypography="reading" member={member} />
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 overflow-clip lg:has-data-[slot=role-sourcing-page]:h-svh">
        <div className="flex min-h-12 items-center gap-2 border-b bg-card px-3 md:hidden">
          <SidebarTrigger label={t("mobile.toggle")} />
          <div className="flex items-center gap-2 font-display type-brand-title font-normal tracking-tight">
            <ProvenaMark className="size-5" />
            <span>{t("appName")}</span>
            <EnvironmentBadge environment={environment} />
          </div>
        </div>
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
