"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import Image from "next/image";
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
import { ThemeMenuGroup } from "@/components/product/theme-menu-group";
import { useSequenceDraftStore } from "@/features/outreach/sequence-drafts";
import { signOut } from "@/lib/auth/actions";

type ShellRoute = "/roles" | "/triage" | "/companies" | "/settings" | "/tasks";

type NavigationItem = {
  href: ShellRoute;
  icon: ComponentType;
  labelKey: "roles" | "triage" | "companies" | "settings" | "tasks";
};

const navigationItems: readonly NavigationItem[] = [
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
  readTriageUnread,
  triageUnread,
  tasksEnabled = false,
  tasksOpen = null,
  tasksReadAt = 0,
  readTasksOpen = null,
}: {
  children: React.ReactNode;
  member: AppShellMember;
  /**
   * Reads the badge again after the Member moves to another page, because
   * navigation does not redraw the layout that supplied `triageUnread`. Null
   * while the inbox gate is closed.
   */
  readTriageUnread: (() => Promise<number | null>) | null;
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
  readTasksOpen?: (() => Promise<number | null>) | null;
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
            <ProvenaMark className="size-6" />
            <span>{t("appName")}</span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <nav aria-label={t("navigationLabel")}>
                <PrimaryNavigation
                  readTriageUnread={readTriageUnread}
                  triageUnread={triageUnread}
                  tasksEnabled={tasksEnabled}
                  tasksOpen={tasksOpen}
                  tasksReadAt={tasksReadAt}
                  readTasksOpen={readTasksOpen}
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
      <SidebarInset className="min-w-0 overflow-hidden">
        <div className="flex min-h-12 items-center gap-2 border-b bg-card px-3 md:hidden">
          <SidebarTrigger label={t("mobile.toggle")} />
          <div className="flex items-center gap-2 font-heading font-semibold">
            <Image
              src="/brand/provena-logo.png"
              alt=""
              width={22}
              height={26}
              className="size-5 object-contain"
            />
            <span>{t("appName")}</span>
          </div>
        </div>
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * The badge count the layout drew, replaced by a fresh read on every change of
 * page. A newer count from the layout (a refresh) wins, and a read that fails
 * draws no badge rather than zero.
 */
function useNavigationCount(
  pathname: string,
  fromLayout: number | null,
  read: (() => Promise<number | null>) | null,
  layoutReadAt = 0,
): number | null {
  const [state, setState] = useState({
    count: fromLayout,
    fromLayout,
    layoutReadAt,
  });
  if (state.fromLayout !== fromLayout || state.layoutReadAt !== layoutReadAt) {
    setState({ count: fromLayout, fromLayout, layoutReadAt });
  }
  const drawnPathname = useRef(pathname);

  useEffect(() => {
    if (read === null || drawnPathname.current === pathname) return;
    drawnPathname.current = pathname;
    let current = true;
    const settle = (count: number | null) => {
      if (current) setState((previous) => ({ ...previous, count }));
    };
    read().then(settle, () => settle(null));
    return () => {
      current = false;
    };
  }, [pathname, read, layoutReadAt]);

  return state.count;
}

function PrimaryNavigation({
  readTriageUnread,
  triageUnread: triageUnreadFromLayout,
  tasksEnabled,
  tasksOpen: tasksOpenFromLayout,
  tasksReadAt,
  readTasksOpen,
}: {
  readTriageUnread: (() => Promise<number | null>) | null;
  triageUnread: number | null;
  tasksEnabled: boolean;
  tasksOpen: number | null;
  tasksReadAt: number;
  readTasksOpen: (() => Promise<number | null>) | null;
}) {
  const pathname = usePathname();
  const triageUnread = useNavigationCount(
    pathname,
    triageUnreadFromLayout,
    readTriageUnread,
  );
  const tasksOpen = useNavigationCount(
    pathname,
    tasksOpenFromLayout,
    readTasksOpen,
    tasksReadAt,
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
