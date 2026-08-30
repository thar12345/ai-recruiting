"use client";

import { useSyncExternalStore, type ComponentType } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  BriefcaseBusinessIcon,
  Building2Icon,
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
import { signOut } from "@/lib/auth/actions";

type ShellRoute = "/roles" | "/triage" | "/companies" | "/settings";

type NavigationItem = {
  href: ShellRoute;
  icon: ComponentType;
  labelKey: "roles" | "triage" | "companies" | "settings";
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
}: {
  children: React.ReactNode;
  member: AppShellMember;
}) {
  const t = useTranslations("Product.Shell");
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
                <PrimaryNavigation />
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
                  <form action={signOut}>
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

function PrimaryNavigation() {
  const pathname = usePathname();
  const t = useTranslations("Product.Shell");
  const { isMobile, setOpenMobile } = useSidebar();

  function closeMobileNavigation() {
    if (isMobile) {
      setOpenMobile(false);
    }
  }

  return (
    <SidebarMenu>
      {navigationItems.map((item) => {
        const Icon = item.icon;
        const isActive =
          pathname === item.href || pathname.startsWith(`${item.href}/`);

        return (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              render={<Link href={item.href} onClick={closeMobileNavigation} />}
              isActive={isActive}
              tooltip={t(item.labelKey)}
            >
              <Icon />
              <span>{t(item.labelKey)}</span>
            </SidebarMenuButton>
            {item.href === "/triage" ? (
              <SidebarMenuBadge>
                {t("unreadCount", { count: 7 })}
              </SidebarMenuBadge>
            ) : null}
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}
