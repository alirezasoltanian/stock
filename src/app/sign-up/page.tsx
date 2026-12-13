import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth-card";
import { SignUpForm } from "@/components/sign-up-form";
import { buttonVariants } from "@/components/ui/button-variants";
import { auth } from "@/lib/auth";
import { readAuthEnv } from "@/lib/env";

export default async function SignUpPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) {
    redirect("/dashboard");
  }

  if (!readAuthEnv().signupEnabled) {
    return (
      <AuthCard title="ثبت‌نام بسته است" description="این نسخه فعلاً فقط برای یک کاربر راه‌اندازی شده است.">
        <Link href="/" className={buttonVariants({ variant: "outline", className: "w-full" })}>
          برگشت به ورود
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="ثبت‌نام">
      <SignUpForm />
    </AuthCard>
  );
}
