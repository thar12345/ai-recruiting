"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ChevronRightIcon,
  LoaderCircleIcon,
  SquarePenIcon,
} from "lucide-react";

import { AccountMenu } from "@/components/product/account-menu";
import { ProvenaMark } from "@/components/product/provena-mark";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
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
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import type { ChatRecentItem } from "@/features/chat/chat-shell-data";
import {
  toSidebarChat,
  unreadSignature,
  withViewed,
} from "@/features/chat/chat-shell-view-model";
import {
  useChatList,
  type ChatListCursor,
} from "@/features/chat/use-chat-list";
import { useViewedChats } from "@/features/chat/use-viewed-chats";
import type { AccountMenuMember } from "@/components/product/account-menu";

export type ChatShellProps = Readonly<{
  children: ReactNode;
  hasMoreRecent: boolean;
  member: AccountMenuMember;
  /** Where the next page of recent chats starts, when there is one. */
  recentCursor: ChatListCursor | null;
  /** Null when the recent chats could not be read. */
  recent: readonly ChatRecentItem[] | null;
  tasksEnabled: boolean;
  triageEnabled: boolean;
}>;

type MoreItem = Readonly<{
  href: "/companies" | "/roles" | "/settings" | "/tasks" | "/triage";
  labelKey: "companies" | "roles" | "settings" | "tasks" | "triage";
}>;

const listViews = ["recent", "archived"] as const;

function viewVariant(selected: boolean) {
  return selected ? "secondary" : "ghost";
}

function titleClass(unread: boolean): string {
  return unread ? "truncate font-semibold" : "truncate";
}

function ChatList({
  hasMoreRecent,
  recent,
  recentCursor,
}: Readonly<{
  hasMoreRecent: boolean;
  recentCursor: ChatListCursor | null;
  recent: readonly ChatRecentItem[] | null;
}>) {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const list = useChatList({
    initial: recent ?? [],
    initialCursor: recentCursor,
    initialHasMore: hasMoreRecent,
  });
  const unavailable =
    list.view === "recent" && !list.searchActive && recent === null;
  const viewedChats = useViewedChats(pathname, unreadSignature(recent));
  const chats = withViewed(list.items.map(toSidebarChat), viewedChats);
  const searchId = "chat-search";

  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent className="flex flex-col gap-2">
          <label className="sr-only" htmlFor={searchId}>
            {t("searchLabel")}
          </label>
          <Input
            aria-describedby={`${searchId}-hint`}
            id={searchId}
            maxLength={200}
            onChange={(event) => list.setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            type="search"
            value={list.query}
          />
          <p className="sr-only" id={`${searchId}-hint`}>
            {t("searchHint")}
          </p>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup aria-label={t("chatsLabel")} role="group">
        <SidebarGroupLabel
          render={<div role="group" aria-label={t("viewLabel")} />}
          className="gap-1"
        >
          {listViews.map((view) => (
            <Button
              aria-pressed={list.view === view}
              className="h-6 px-1.5"
              key={view}
              onClick={() => list.setView(view)}
              size="xs"
              type="button"
              variant={viewVariant(list.view === view)}
            >
              {t(view)}
            </Button>
          ))}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          {unavailable ? (
            <p className="px-2 py-1.5 type-caption text-sidebar-foreground">
              {t("recentUnavailable")}
            </p>
          ) : list.failed ? (
            <p
              className="px-2 py-1.5 type-caption text-sidebar-foreground"
              role="status"
            >
              {t("listFailed")}
            </p>
          ) : list.loading ? (
            <p
              className="px-2 py-1.5 type-caption text-sidebar-foreground"
              role="status"
            >
              {t("searching")}
            </p>
          ) : chats.length === 0 ? (
            <p
              className="px-2 py-1.5 type-caption text-sidebar-foreground"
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
                    isActive={pathname === chat.href}
                    render={
                      <Link
                        href={chat.href}
                        onClick={() => {
                          if (isMobile) setOpenMobile(false);
                        }}
                      />
                    }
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
              {list.loadingMore ? t("loadingMore") : t("loadMore")}
            </Button>
          ) : null}
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );
}

function MoreMenu({
  tasksEnabled,
  triageEnabled,
}: Readonly<{ tasksEnabled: boolean; triageEnabled: boolean }>) {
  const t = useTranslations("Product.Chat.shell.sidebar");
  const shell = useTranslations("Product.Shell");
  const { isMobile, setOpenMobile } = useSidebar();
  const items: readonly MoreItem[] = [
    ...(triageEnabled
      ? ([{ href: "/triage", labelKey: "triage" }] as const)
      : []),
    { href: "/companies", labelKey: "companies" },
    { href: "/roles", labelKey: "roles" },
    ...(tasksEnabled ? ([{ href: "/tasks", labelKey: "tasks" }] as const) : []),
    { href: "/settings", labelKey: "settings" },
  ];

  return (
    <SidebarGroup>
      <Collapsible className="group/more">
        <CollapsibleTrigger render={<SidebarMenuButton className="w-full" />}>
          <ChevronRightIcon
            aria-hidden="true"
            className="transition-transform group-data-open/more:rotate-90 motion-reduce:transition-none"
          />
          <span>{t("moreLabel")}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <nav aria-label={t("moreNavigationLabel")}>
            <SidebarMenuSub>
              {items.map((item) => (
                <SidebarMenuSubItem key={item.href}>
                  <SidebarMenuSubButton
                    render={
                      <Link
                        href={item.href}
                        onClick={() => {
                          if (isMobile) setOpenMobile(false);
                        }}
                      />
                    }
                  >
                    <span>{shell(item.labelKey)}</span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              ))}
            </SidebarMenuSub>
          </nav>
        </CollapsibleContent>
      </Collapsible>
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
              <span>{t("newChat")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * The chat's own frame: New chat, search, the Member's chats with an unread
 * mark, and a More entry for today's pages. On a phone the sidebar is a drawer.
 */
export function ChatShell({
  children,
  hasMoreRecent,
  member,
  recent,
  recentCursor,
  tasksEnabled,
  triageEnabled,
}: ChatShellProps) {
  const t = useTranslations("Product.Shell");

  return (
    <SidebarProvider>
      <Sidebar
        collapsible="offcanvas"
        mobileCloseLabel={t("mobile.close")}
        mobileDescription={t("mobile.description")}
        mobileTitle={t("mobile.title")}
      >
        <SidebarHeader className="px-3 pt-3 pb-2">
          <Link
            href="/chat"
            className="flex h-9 items-center gap-2 rounded-lg px-2 font-heading font-semibold text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <ProvenaMark className="size-6" surface="sidebar" />
            <span>{t("appName")}</span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <NewChatLink />
          <ChatList
            hasMoreRecent={hasMoreRecent}
            recent={recent}
            recentCursor={recentCursor}
          />
          <MoreMenu tasksEnabled={tasksEnabled} triageEnabled={triageEnabled} />
        </SidebarContent>
        <SidebarFooter className="p-2">
          <AccountMenu member={member} />
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 overflow-clip">
        <div className="flex min-h-12 items-center gap-2 border-b bg-card px-3 md:hidden">
          <SidebarTrigger label={t("mobile.toggle")} />
          <div className="flex items-center gap-2 font-heading font-semibold">
            <ProvenaMark className="size-5" />
            <span>{t("appName")}</span>
          </div>
        </div>
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
