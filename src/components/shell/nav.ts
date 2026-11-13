import {
  BotIcon,
  BriefcaseBusinessIcon,
  ClipboardCheckIcon,
  LayoutDashboardIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  /** The phase that builds this page. Items without one are live. */
  comingInPhase?: number;
};

export const navItems: NavItem[] = [
  { title: "داشبورد", href: "/dashboard", icon: LayoutDashboardIcon },
  { title: "پورتفولیوها", href: "/portfolios", icon: BriefcaseBusinessIcon, comingInPhase: 1 },
  { title: "دستیار", href: "/assistant", icon: BotIcon, comingInPhase: 2 },
  { title: "پیشنهادها", href: "/proposals", icon: ClipboardCheckIcon, comingInPhase: 2 },
  { title: "تنظیمات", href: "/settings", icon: SettingsIcon, comingInPhase: 4 },
];
