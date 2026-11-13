"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

const signUpSchema = z.object({
  username: z.string().trim().min(3, "نام کاربری باید حداقل ۳ کاراکتر باشد.").max(30, "نام کاربری نباید بیشتر از ۳۰ کاراکتر باشد."),
  email: z.string().trim().email("یک ایمیل معتبر وارد کنید."),
  password: z.string().min(8, "گذرواژه باید حداقل ۸ کاراکتر باشد."),
});

type FieldErrors = Partial<Record<keyof z.infer<typeof signUpSchema>, string>>;

export function SignUpForm() {
  const router = useRouter();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const result = signUpSchema.safeParse({
      username: formData.get("username"),
      email: formData.get("email"),
      password: formData.get("password"),
    });

    if (!result.success) {
      const fieldErrors = result.error.flatten().fieldErrors;
      setErrors({ username: fieldErrors.username?.[0], email: fieldErrors.email?.[0], password: fieldErrors.password?.[0] });
      return;
    }

    setErrors({});
    setFormError("");
    setIsLoading(true);
    const { error } = await authClient.signUp.email({
      ...result.data,
      name: result.data.username,
    });
    setIsLoading(false);

    if (error) {
      setFormError(error.message || "ثبت‌نام انجام نشد.");
      return;
    }

    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <label className="block text-sm font-medium text-foreground">
        نام کاربری
        <Input name="username" autoComplete="username" aria-invalid={Boolean(errors.username)} aria-describedby={errors.username ? "username-error" : undefined} className="mt-2 h-11" />
        {errors.username && <span id="username-error" className="mt-2 block text-xs text-destructive">{errors.username}</span>}
      </label>
      <label className="block text-sm font-medium text-foreground">
        ایمیل
        <Input name="email" type="email" dir="ltr" autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "email-error" : undefined} className="mt-2 h-11 text-left" />
        {errors.email && <span id="email-error" className="mt-2 block text-xs text-destructive">{errors.email}</span>}
      </label>
      <label className="block text-sm font-medium text-foreground">
        گذرواژه
        <Input name="password" type="password" autoComplete="new-password" aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? "password-error" : undefined} className="mt-2 h-11" />
        {errors.password && <span id="password-error" className="mt-2 block text-xs text-destructive">{errors.password}</span>}
      </label>
      {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
      <Button type="submit" disabled={isLoading} className="h-11 w-full">{isLoading ? "در حال ثبت‌نام..." : "ثبت‌نام"}</Button>
      <p className="text-center text-sm text-muted-foreground">حساب دارید؟ <Link href="/" className="text-foreground underline underline-offset-4">ورود</Link></p>
    </form>
  );
}
