import {
  BookOpenCheckIcon,
  BotIcon,
  ChartCandlestickIcon,
  BriefcaseBusinessIcon,
  ClipboardCheckIcon,
  GitBranchIcon,
  LandmarkIcon,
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
  { title: "تحلیل تکنیکال", href: "/technical", icon: ChartCandlestickIcon },
  { title: "پورتفولیوها", href: "/portfolios", icon: BriefcaseBusinessIcon },
  { title: "منابع سرمایه", href: "/sources", icon: LandmarkIcon },
  { title: "دستیار", href: "/assistant", icon: BotIcon },
  { title: "پیشنهادها", href: "/proposals", icon: ClipboardCheckIcon },
  { title: "ژورنال و قواعد", href: "/journal", icon: BookOpenCheckIcon },
  { title: "کانال‌ها و شاخه‌ها", href: "/channels", icon: GitBranchIcon },
  { title: "تنظیمات", href: "/settings", icon: SettingsIcon },
];
