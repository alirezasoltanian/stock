import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth-card";
import { LoginForm } from "@/components/login-form";
import { auth } from "@/lib/auth";
import { readAuthEnv } from "@/lib/env";

export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) {
    redirect("/dashboard");
  }

  return (
    <AuthCard title="ورود" description="دستیار بورس">
      <LoginForm signupEnabled={readAuthEnv().signupEnabled} />
    </AuthCard>
  );
}
