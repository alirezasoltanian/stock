"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { ChartCandlestickIcon, LoaderIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { formatNumberFa } from "@/lib/format";

import { navItems } from "./nav";
import { UserMenu } from "./user-menu";

function NavPendingIndicator() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <LoaderIcon aria-hidden="true" className="ms-auto size-3.5 shrink-0 animate-spin text-muted-foreground" />;
}

export function AppSidebar({
  workspaceName,
  username,
  pendingProposals,
}: {
  workspaceName: string;
  username: string;
  pendingProposals: number;
}) {
  const pathname = usePathname();

  return (
    <Sidebar side="right" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/dashboard" />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <ChartCandlestickIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-start leading-tight">
                <span className="truncate font-semibold">دستیار بورس</span>
                <span className="truncate text-xs text-muted-foreground">{workspaceName}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.href}>
                  {item.comingInPhase ? (
                    <>
                      <SidebarMenuButton disabled>
                        <item.icon />
                        <span>{item.title}</span>
                      </SidebarMenuButton>
                      <SidebarMenuBadge>
                        <Badge variant="outline">فاز {formatNumberFa(item.comingInPhase)}</Badge>
                      </SidebarMenuBadge>
                    </>
                  ) : (
                    <SidebarMenuButton
                      isActive={pathname === item.href || pathname.startsWith(`${item.href}/`) || (item.href === "/portfolios" && pathname.startsWith("/accounts"))}
                      tooltip={{ children: item.title, side: "left" }}
                      render={<Link href={item.href} />}
                    >
                      <item.icon />
                      <span>{item.title}</span>
                      <NavPendingIndicator />
                    </SidebarMenuButton>
                  )}
                  {item.href === "/proposals" && pendingProposals > 0 && (
                    <SidebarMenuBadge>
                      <Badge>{formatNumberFa(pendingProposals)}</Badge>
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu username={username} />
      </SidebarFooter>
    </Sidebar>
  );
}
