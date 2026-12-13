import { AppSidebar } from "@/components/shell/app-sidebar";
import { AppActionsProvider } from "@/components/assistant/app-actions";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { db } from "@/db";
import { pendingCount } from "@/lib/proposals/service";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { requireWorkspaceSession } from "@/lib/auth/session";
import { formatDateFa } from "@/lib/format";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace } = await requireWorkspaceSession();
  const pendingProposals = await pendingCount({ db, organizationId: workspace.id, userId: user.id });

  return (
    <SidebarProvider>
      <AppSidebar workspaceName={workspace.name} username={user.username ?? user.name} pendingProposals={pendingProposals} />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ms-1" />
          <Separator orientation="vertical" className="me-2 h-4" />
          <span className="text-sm text-muted-foreground">امروز {formatDateFa(new Date())}</span>
        </header>
        <AppActionsProvider key={`${workspace.id}:${user.id}`}>
          <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">{children}</div>
          <AssistantWidget />
        </AppActionsProvider>
      </SidebarInset>
    </SidebarProvider>
  );
}
