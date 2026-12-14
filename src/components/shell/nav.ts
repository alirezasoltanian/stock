import {
  BookOpenCheckIcon,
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
  { title: "پورتفولیوها", href: "/portfolios", icon: BriefcaseBusinessIcon },
  { title: "دستیار", href: "/assistant", icon: BotIcon },
  { title: "پیشنهادها", href: "/proposals", icon: ClipboardCheckIcon },
  { title: "ژورنال و قواعد", href: "/journal", icon: BookOpenCheckIcon },
  { title: "تنظیمات", href: "/settings", icon: SettingsIcon, comingInPhase: 4 },
];
