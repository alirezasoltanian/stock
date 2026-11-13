export const proposalStatusLabels: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  pending: { label: "در انتظار تأیید", variant: "default" },
  applied: { label: "ثبت شد", variant: "secondary" },
  rejected: { label: "رد شد", variant: "outline" },
  expired: { label: "منقضی", variant: "outline" },
  failed: { label: "ثبت نشد", variant: "destructive" },
};
