import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth-card";
import { LoginForm } from "@/components/login-form";
import { auth } from "@/lib/auth";
import { localDevCredentials } from "@/lib/auth/local-dev";
import { readAuthEnv } from "@/lib/env";

export default async function Home({ searchParams }: { searchParams: Promise<{ localLoginFailed?: string }> }) {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (session) {
    redirect("/dashboard");
  }
  if (!(await searchParams).localLoginFailed && localDevCredentials(requestHeaders)) {
    redirect("/api/auth/local-login");
  }

  return (
    <AuthCard title="ورود" description="دستیار بورس">
      <LoginForm signupEnabled={readAuthEnv().signupEnabled} />
    </AuthCard>
  );
}
