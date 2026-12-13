"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

const loginSchema = z.object({
  username: z.string().trim().min(1, "نام کاربری را وارد کنید."),
  password: z.string().min(1, "گذرواژه را وارد کنید."),
});

type FieldErrors = Partial<Record<keyof z.infer<typeof loginSchema>, string>>;

export function LoginForm({ signupEnabled }: { signupEnabled: boolean }) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isLoading, setIsLoading] = useState(false);
  const [formError, setFormError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const result = loginSchema.safeParse({
      username: formData.get("username"),
      password: formData.get("password"),
    });

    if (!result.success) {
      const fieldErrors = result.error.flatten().fieldErrors;
      setErrors({ username: fieldErrors.username?.[0], password: fieldErrors.password?.[0] });
      return;
    }

    setErrors({});
    setFormError("");
    setIsLoading(true);
    try {
      const { error } = await authClient.signIn.username(result.data);
      if (!error) {
        window.location.replace("/dashboard");
        return;
      }
      setFormError(error.message || "نام کاربری یا گذرواژه درست نیست.");
    } catch {
      setFormError("ورود انجام نشد. دوباره تلاش کنید.");
    }
    setIsLoading(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <label className="block text-sm font-medium text-foreground">
        نام کاربری
        <Input name="username" autoComplete="username" aria-invalid={Boolean(errors.username)} aria-describedby={errors.username ? "username-error" : undefined} className="mt-2 h-11" />
        {errors.username && <span id="username-error" className="mt-2 block text-xs text-destructive">{errors.username}</span>}
      </label>
      <label className="block text-sm font-medium text-foreground">
        گذرواژه
        <Input name="password" type="password" autoComplete="current-password" aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? "password-error" : undefined} className="mt-2 h-11" />
        {errors.password && <span id="password-error" className="mt-2 block text-xs text-destructive">{errors.password}</span>}
      </label>
      {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
      <Button type="submit" disabled={isLoading} className="h-11 w-full">{isLoading ? "در حال ورود..." : "ورود"}</Button>
      {signupEnabled && <p className="text-center text-sm text-muted-foreground">حساب ندارید؟ <Link href="/sign-up" className="text-foreground underline underline-offset-4">ثبت‌نام</Link></p>}
    </form>
  );
}
