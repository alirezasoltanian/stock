# دستیار بورس

اپ شخصی مدیریت پورتفولیوی بورس ایران با یک دستیار هوش مصنوعی که فقط پیشنهاد می‌دهد و هیچ عددی را بدون تأیید عوض نمی‌کند.

- واژه‌نامه: [GLOSSARY.md](GLOSSARY.md)
- تصمیم‌های معماری: [docs/adr](docs/adr)
- برنامه‌ی فازها: [docs/plan.md](docs/plan.md)
- استقرار: [docs/deploy.md](docs/deploy.md)

## اجرا در محیط توسعه

از روی `.env.example` یک `.env` بسازید، بعد:

```bash
pnpm install
pnpm dev       # وب
pnpm worker    # کارهای پس‌زمینه
pnpm test      # تست‌ها
```

## امتحان بدون دیتابیس واقعی

دفتر کل فقط اضافه می‌شود و هیچ ردیفی پاک نمی‌شود، پس برای امتحان از دیتابیس واقعی استفاده نکنید. یک Postgres موقت محلی:

```bash
pnpm dev:db
```

بعد اپ را با `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres` و `DATABASE_POOL_MAX=1` اجرا کنید (پیکربندی `stock-web-local-db` در `.claude/launch.json` همین را دارد). برای پر کردنش با دو حساب نمونه: `pnpm tsx scripts/dev-seed.ts` با همان `DATABASE_URL`.

## VPN

TSETMC و نوبیتکس IP خارجی را رد می‌کنند. اگر VPN با متغیرهای `HTTP_PROXY`/`HTTPS_PROXY` روشن است، این دامنه‌ها را در `NO_PROXY` بگذارید: `cdn.tsetmc.com,apiv2.nobitex.ir`. روی سرور ایران لازم نیست.

## چک‌های زنده

به گیت‌وی، MinIO و منابع بازار وصل می‌شوند:

```bash
pnpm smoke:ai
pnpm setup:storage
pnpm smoke:market
```
