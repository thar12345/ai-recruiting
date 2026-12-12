"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { ChevronUpIcon, LogOutIcon } from "lucide-react";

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
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { ThemeMenuGroup } from "@/components/product/theme-menu-group";
import { useSequenceDraftStore } from "@/features/outreach/sequence-drafts";
import { signOut } from "@/lib/auth/actions";
import { cn } from "@/lib/utils";

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export type AccountMenuMember = Readonly<{
  avatarUrl: string | null;
  displayName: string | null;
  initials: string;
}>;

/** The Member, their appearance setting and sign out, at the foot of a sidebar. */
export function AccountMenu({
  labelTypography = "control",
  member,
}: Readonly<{
  labelTypography?: "control" | "reading";
  member: AccountMenuMember;
}>) {
  const t = useTranslations("Product.Shell");
  const draftStore = useSequenceDraftStore();
  const memberLabel = member.displayName ?? t("memberFallback");
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );

  return (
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
            <span
              className={cn(
                "truncate",
                labelTypography === "reading" && "type-reading",
              )}
            >
              {memberLabel}
            </span>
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
  );
}
