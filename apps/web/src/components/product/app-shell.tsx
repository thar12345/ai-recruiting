"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  BriefcaseBusinessIcon,
  Building2Icon,
  ListTodoIcon,
  ChevronUpIcon,
  InboxIcon,
  LogOutIcon,
  MessageSquareIcon,
  SettingsIcon,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { ProvenaMark } from "@/components/product/provena-mark";
import {
  shellBadgesPath,
  shellBadgesResponseSchema,
} from "@/components/product/shell-badges-contract";
import { ThemeMenuGroup } from "@/components/product/theme-menu-group";
import { useSequenceDraftStore } from "@/features/outreach/sequence-drafts";
import { signOut } from "@/lib/auth/actions";

type ShellRoute =
  "/chat" | "/roles" | "/triage" | "/companies" | "/settings" | "/tasks";

type NavigationItem = {
  href: ShellRoute;
  icon: ComponentType;
  labelKey: "chat" | "roles" | "triage" | "companies" | "settings" | "tasks";
};

const navigationItems: readonly NavigationItem[] = [
  { href: "/chat", icon: MessageSquareIcon, labelKey: "chat" },
  {
    href: "/roles",
    icon: BriefcaseBusinessIcon,
    labelKey: "roles",
  },
  {
    href: "/triage",
    icon: InboxIcon,
    labelKey: "triage",
  },
  {
    href: "/companies",
    icon: Building2Icon,
    labelKey: "companies",
  },
  {
    href: "/settings",
    icon: SettingsIcon,
    labelKey: "settings",
  },
  { href: "/tasks", icon: ListTodoIcon, labelKey: "tasks" },
] as const;

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

type AppShellMember = Readonly<{
  avatarUrl: string | null;
  displayName: string | null;
  initials: string;
}>;

export function AppShell({
  children,
  member,
  triageEnabled,
  triageUnread,
  tasksEnabled = false,
  tasksOpen = null,
  tasksReadAt = 0,
  chatEnabled = false,
}: {
  children: React.ReactNode;
  member: AppShellMember;
  /**
   * Whether the inbox gate is open. Navigation does not redraw the layout that
   * supplied `triageUnread`, so while either gate is open the badges are read
   * again from the badges route when the Member moves to another page.
   */
  triageEnabled: boolean;
  /**
   * Unread open Triage threads plus unmatched ones under the Member's scope.
   * Null when the inbox gate is closed, the read failed or the count is zero,
   * and then no badge is drawn.
   */
  triageUnread: number | null;
  tasksEnabled?: boolean;
  tasksOpen?: number | null;
  /** Identifies a new server read even when its count matches an older read. */
  tasksReadAt?: number;
  /** Whether the Member is enrolled in the chat pilot. */
  chatEnabled?: boolean;
}) {
  const t = useTranslations("Product.Shell");
  const draftStore = useSequenceDraftStore();
  const memberLabel = member.displayName ?? t("memberFallback");
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );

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
            href="/roles"
            className="flex h-9 items-center gap-2 rounded-lg px-2 font-heading font-semibold text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <ProvenaMark className="size-6" surface="sidebar" />
            <span>{t("appName")}</span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <nav aria-label={t("navigationLabel")}>
                <PrimaryNavigation
                  chatEnabled={chatEnabled}
                  triageEnabled={triageEnabled}
                  triageUnread={triageUnread}
                  tasksEnabled={tasksEnabled}
                  tasksOpen={tasksOpen}
                  tasksReadAt={tasksReadAt}
                />
              </nav>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<SidebarMenuButton size="lg" />}
                  disabled={!mounted}
                >
                  <Avatar size="sm" aria-hidden="true">
                    {member.avatarUrl === null ? null : (
                      <AvatarImage
                        src={member.avatarUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                    )}
                    <AvatarFallback>{member.initials}</AvatarFallback>
                  </Avatar>
                  <span className="truncate">{memberLabel}</span>
                  <ChevronUpIcon className="ml-auto" />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="start"
                  landmarkLabel={t("accountMenuLabel")}
                >
                  <DropdownMenuGroup>
                    <ThemeMenuGroup />
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <form action={signOut} onSubmit={() => draftStore?.clear()}>
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        render={<button type="submit" />}
                        nativeButton
                      >
                        <LogOutIcon />
                        {t("signOut")}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </form>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 overflow-clip lg:has-data-[slot=role-sourcing-page]:h-svh">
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

type NavigationBadges = Readonly<{
  tasks: Readonly<{
    count: number | null;
    fromLayout: number | null;
    layoutReadAt: number;
  }>;
  triage: Readonly<{ count: number | null; fromLayout: number | null }>;
}>;

/**
 * The badge counts the layout drew, replaced by one fresh read of the badges
 * route on every change of page. A newer count from the layout (a refresh)
 * wins and drops a read still in flight, and a read that fails draws no badge
 * rather than zero. Nothing is read while both gates are closed. The read is a
 * plain request rather than a Server Action, so it never waits behind a
 * refresh or a mutation in the router's action queue.
 */
function useNavigationBadges(
  pathname: string,
  gates: Readonly<{ tasksEnabled: boolean; triageEnabled: boolean }>,
  fromLayout: Readonly<{
    tasksOpen: number | null;
    tasksReadAt: number;
    triageUnread: number | null;
  }>,
): Readonly<{ tasksOpen: number | null; triageUnread: number | null }> {
  const { tasksEnabled, triageEnabled } = gates;
  const { tasksOpen, tasksReadAt, triageUnread } = fromLayout;
  const [state, setState] = useState<NavigationBadges>({
    tasks: {
      count: tasksOpen,
      fromLayout: tasksOpen,
      layoutReadAt: tasksReadAt,
    },
    triage: { count: triageUnread, fromLayout: triageUnread },
  });
  const triageStale = state.triage.fromLayout !== triageUnread;
  const tasksStale =
    state.tasks.fromLayout !== tasksOpen ||
    state.tasks.layoutReadAt !== tasksReadAt;
  if (triageStale || tasksStale) {
    setState({
      tasks: tasksStale
        ? {
            count: tasksOpen,
            fromLayout: tasksOpen,
            layoutReadAt: tasksReadAt,
          }
        : state.tasks,
      triage: triageStale
        ? { count: triageUnread, fromLayout: triageUnread }
        : state.triage,
    });
  }
  const drawnPathname = useRef(pathname);

  useEffect(() => {
    if (drawnPathname.current === pathname) return;
    drawnPathname.current = pathname;
    if (!triageEnabled && !tasksEnabled) return;
    const controller = new AbortController();
    const settle = (counts: {
      tasksOpen: number | null;
      triageUnread: number | null;
    }) => {
      if (controller.signal.aborted) return;
      setState((previous) => ({
        tasks: tasksEnabled
          ? { ...previous.tasks, count: counts.tasksOpen }
          : previous.tasks,
        triage: triageEnabled
          ? { ...previous.triage, count: counts.triageUnread }
          : previous.triage,
      }));
    };
    const failed = { tasksOpen: null, triageUnread: null };
    fetch(shellBadgesPath, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return failed;
        const parsed = shellBadgesResponseSchema.safeParse(
          await response.json(),
        );
        return parsed.success ? parsed.data : failed;
      })
      .then(settle, () => settle(failed));
    return () => {
      controller.abort();
    };
  }, [
    pathname,
    tasksEnabled,
    tasksOpen,
    tasksReadAt,
    triageEnabled,
    triageUnread,
  ]);

  return { tasksOpen: state.tasks.count, triageUnread: state.triage.count };
}

function PrimaryNavigation({
  chatEnabled,
  triageEnabled,
  triageUnread: triageUnreadFromLayout,
  tasksEnabled,
  tasksOpen: tasksOpenFromLayout,
  tasksReadAt,
}: {
  chatEnabled: boolean;
  triageEnabled: boolean;
  triageUnread: number | null;
  tasksEnabled: boolean;
  tasksOpen: number | null;
  tasksReadAt: number;
}) {
  const pathname = usePathname();
  const { tasksOpen, triageUnread } = useNavigationBadges(
    pathname,
    { tasksEnabled, triageEnabled },
    {
      tasksOpen: tasksOpenFromLayout,
      tasksReadAt,
      triageUnread: triageUnreadFromLayout,
    },
  );
  const t = useTranslations("Product.Shell");
  const format = useFormatter();
  const { isMobile, setOpenMobile } = useSidebar();

  function closeMobileNavigation() {
    if (isMobile) {
      setOpenMobile(false);
    }
  }

  return (
    <SidebarMenu>
      {navigationItems.map((item) => {
        if (item.href === "/tasks" && !tasksEnabled) return null;
        if (item.href === "/chat" && !chatEnabled) return null;
        const Icon = item.icon;
        const isActive =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        const badge =
          item.href === "/triage" && triageUnread !== null && triageUnread > 0
            ? triageUnread
            : item.href === "/tasks" && tasksOpen !== null && tasksOpen > 0
              ? tasksOpen
              : null;

        return (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              render={
                <Link
                  href={item.href}
                  onClick={closeMobileNavigation}
                  aria-label={
                    badge === null
                      ? undefined
                      : item.href === "/tasks"
                        ? t("tasksOpen", { count: badge })
                        : t("triageUnread", { count: badge })
                  }
                />
              }
              isActive={isActive}
              tooltip={t(item.labelKey)}
            >
              <Icon />
              <span>{t(item.labelKey)}</span>
            </SidebarMenuButton>
            {badge === null ? null : (
              <SidebarMenuBadge variant="primary" aria-hidden="true">
                {format.number(badge)}
              </SidebarMenuBadge>
            )}
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}
