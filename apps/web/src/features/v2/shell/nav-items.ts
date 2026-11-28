import {
  BriefcaseIcon,
  Building2Icon,
  ChartColumnIcon,
  DatabaseIcon,
  HouseIcon,
  InboxIcon,
  MailIcon,
  MessageCircleIcon,
  PlugIcon,
  SettingsIcon,
  TargetIcon,
  UsersIcon,
} from "lucide-react";

import { v2Routes } from "./routes";

export const v2NavItems = [
  { key: "home", href: v2Routes.home, labelKey: "nav.home", icon: HouseIcon },
  {
    key: "chat",
    href: v2Routes.chat,
    labelKey: "nav.chat",
    icon: MessageCircleIcon,
  },
  {
    key: "roles",
    href: v2Routes.roles,
    labelKey: "nav.roles",
    icon: BriefcaseIcon,
  },
  {
    key: "companies",
    href: v2Routes.companies,
    labelKey: "nav.companies",
    icon: Building2Icon,
  },
  {
    key: "sourcing",
    href: v2Routes.sourcing,
    labelKey: "nav.sourcing",
    icon: TargetIcon,
  },
  {
    key: "candidates",
    href: v2Routes.candidates,
    labelKey: "nav.candidates",
    icon: UsersIcon,
  },
  {
    key: "outreach",
    href: v2Routes.outreach,
    labelKey: "nav.outreach",
    icon: MailIcon,
  },
  {
    key: "triage",
    href: v2Routes.triage,
    labelKey: "nav.triage",
    icon: InboxIcon,
  },
  {
    key: "metrics",
    href: v2Routes.metrics,
    labelKey: "nav.metrics",
    icon: ChartColumnIcon,
  },
  {
    key: "database",
    href: v2Routes.database,
    labelKey: "nav.database",
    icon: DatabaseIcon,
  },
  { key: "mcp", href: v2Routes.mcp, labelKey: "nav.mcp", icon: PlugIcon },
] as const;

export const v2SettingsNavItem = {
  key: "settings",
  href: v2Routes.settings,
  labelKey: "nav.settings",
  icon: SettingsIcon,
} as const;

export type V2NavItem = (typeof v2NavItems)[number] | typeof v2SettingsNavItem;
