# Authentication & Session

Authentication lets a user sign in with username and password (or register when `SIGNUP_ENABLED=true`), redirects authenticated users away from `/` to `/dashboard`, and blocks unauthenticated access to app routes.

## Sub-features

- `auth-guard` redirects unauthenticated visits to `/dashboard` back to `/`.
- `auth-login-validation` shows Persian field errors when submitting an empty login form.
- `auth-login-form` authenticates `verifyuser` through the `/` login form and lands on `/dashboard`.
- `auth-local-login` authenticates via `/api/auth/local-login` in loopback dev mode.
- `auth-signup-page` renders the registration form at `/sign-up` when `SIGNUP_ENABLED=true`.

## How to get to it (user POV)

- Open `/` in an unauthenticated browser (or `/?localLoginFailed=1` to bypass automatic loopback redirect and use the manual login form).
- Click the `ثبت‌نام` link at the bottom of the login card, or navigate directly to `/sign-up`.
- Navigate to `/dashboard` while signed out to verify the session guard redirects to `/`.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) and browser has no active session yet.

- **Open login form without auto-redirect.** Navigate to `/?localLoginFailed=1`. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto "/?localLoginFailed=1" --run-id <runId> --wait-text "ورود"`. The auth card shows title `ورود`, subtitle `دستیار بورس`, inputs `نام کاربری` and `گذرواژه`, and button `ورود`.
- **Check empty-form validation.** Click `ورود` without filling fields. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "ورود"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --text "نام کاربری را وارد کنید."`. Validation errors appear for both username and password.
- **Sign in via real form.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts login --run-id <runId> --form`. The browser fills `نام کاربری` (`verifyuser`) and `گذرواژه`, submits `ورود`, and redirects to `/dashboard` with heading `داشبورد`.
- **Confirm session persistence.** Reload `/dashboard`. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /dashboard --run-id <runId> --wait-text "داشبورد"`. The dashboard remains accessible without redirecting to `/`.
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/auth/dashboard-after-login.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/auth/dashboard-after-login.png"`. Both show `دستیار بورس` in the sidebar and `داشبورد` as the heading.

## Gotchas

- Because `launch` enables `STOCK_LOOPBACK_DEV=true` with `STOCK_DEV_USERNAME` and `STOCK_DEV_PASSWORD`, visiting plain `/` while signed out automatically redirects to `/api/auth/local-login` and then `/dashboard`. Always use `/?localLoginFailed=1` when testing the manual login form.
- On a `--no-seed` run, `verifyuser` does not exist yet; visiting `/` will fail local-login and land on `/?localLoginFailed=1`, where you can click `ثبت‌نام` to test fresh sign-up.
