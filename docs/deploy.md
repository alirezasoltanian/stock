# استقرار روی سرور

اپ دو کانتینر دارد: `web` (Next.js) و `worker` (کارهای پس‌زمینه). Postgres، MinIO، گیت‌وی و Nginx Proxy Manager از قبل روی همین سرور هستند.

## یک بار، قبل از اولین استقرار

1. **MinIO:** رمز `minioadmin` را عوض کنید و یک access key بسازید که فقط به باکت `stock` دسترسی دارد. باکت را `pnpm setup:storage` می‌سازد و چک می‌کند که خصوصی بماند.
2. **فایل env:** از روی `.env.example` یک `.env.production` بسازید. در `DATABASE_URL` به‌جای IP عمومی از `host.docker.internal` استفاده کنید.
3. **شبکه‌ی NPM:** اسم شبکه‌ی Docker که Nginx Proxy Manager در آن است را پیدا کنید و اگر `npm_default` نیست، در `PROXY_NETWORK` بگذارید:

   ```bash
   docker network ls
   ```

4. **فایروال:** پورت Postgres (5432) را فقط برای IPهای لازم باز بگذارید.

## ساخت و اجرا

اگر Docker Hub از سرور در دسترس نیست، `NODE_IMAGE` را روی یک mirror بگذارید (مثلاً `docker.arvancloud.ir/node:24-slim`) و در صورت نیاز `NPM_REGISTRY` را هم.

```bash
docker compose build
```

```bash
docker compose up -d
```

بعد از اولین اجرا، برای کاربرانی که قبل از فضای کاری ساخته شده‌اند:

```bash
docker compose run --rm worker node_modules/.bin/tsx scripts/backfill-workspaces.ts
```

## Nginx Proxy Manager

یک Proxy Host برای `stock.solop.ir`:

- Forward: `http`، میزبان `web` (یا اسم کانتینر)، پورت `3000`
- SSL: گواهی Let's Encrypt، Force SSL
- Websockets Support: روشن
- در Advanced این را بگذارید تا جواب‌های استریم‌شده‌ی دستیار تکه‌تکه برسند:

  ```nginx
  proxy_buffering off;
  proxy_read_timeout 300s;
  client_max_body_size 20m;
  ```

## چک بعد از استقرار

- صفحه‌ی ورود روی `https://stock.solop.ir` باز می‌شود و `/sign-up` می‌گوید ثبت‌نام بسته است.
- لاگ worker هر ده دقیقه یک `heartbeat` دارد:

  ```bash
  docker compose logs -f worker
  ```

## اینباکس مستقیم تلگرام با Matsurify Gateway (کاملاً ایزوله برای همین پروژه)

برای دریافت مستقیم پیام‌های فورواردشده در تلگرام روی سرور ایران — **بدون تغییر تنظیمات کل VPS و بدون اثر روی پروژه‌های دیگر** — یک سایدکار اختیاری به اسم `stock-telegram-proxy` در `docker-compose.yml` زیر پروفایل `telegram-proxy` تعریف شده است:

- فقط داخل شبکهٔ داخلی همین پروژه (`default`) است، هیچ پورتی روی هاست باز نمی‌کند و به `shared_network` وصل نمی‌شود.
- پروکسی **فقط** به کلاینت تلگرام (`TELEGRAM_PROXY_URL`) داده می‌شود؛ بله، TSETMC، کدال، Postgres، MinIO و گیت‌وی همچنان مستقیم روی شبکه ایران کار می‌کنند.
- اگر اینترنت بین‌الملل یا اشتراک قطع شود، لوپ تلگرام آرام منتظر می‌ماند و **بله (گروه خصوصی یا دستور `/save` در پی‌وی) بدون وقفه به‌عنوان مسیر پشتیبان کار می‌کند**؛ همچنین منابع کانال بر اساس `@username` یکپارچه می‌شوند تا کارنامهٔ کانال‌ها دو تکه نشود.

### راه‌اندازی

1. در `.env.production` مقادیر زیر را اضافه کنید:

   ```dotenv
   TELEGRAM_BOT_TOKEN=...
   TELEGRAM_PROXY_USER=stock
   TELEGRAM_PROXY_PASS=یک-رمز-تصادفی
   TELEGRAM_PROXY_URL=http://stock:یک-رمز-تصادفی@stock-telegram-proxy:8080
   MATSURIFY_SUB_URL=https://لینک-اشتراک-متسوریفای
   MATSURIFY_MODE=fastest
   ```

2. با پروفایل `telegram-proxy` بالا بیاورید:

   ```bash
   docker compose --env-file .env.production --profile telegram-proxy up -d
   ```

   *(اگر GHCR از سرور ایران مستقیم در دسترس نبود، ایمیج `ghcr.io/matsurify-vpn/matsurify-gateway:latest` را روی یک سیستم دیگر `docker pull` و `docker save | gzip` کرده و روی سرور با `docker load` وارد کنید.)*

3. در صفحهٔ `/channels` دکمهٔ «ساخت کد اتصال اینباکس» را بزنید و `/bind CODE` را داخل **کانال خصوصی تلگرام** (که بات در آن ادمین است) یا مستقیم در **پی‌وی بات تلگرام** بفرستید.
4. برای خاموش کردن کامل سایدکار در هر زمان بدون دست زدن به وب و بله:

   ```bash
   docker compose stop stock-telegram-proxy && docker compose rm -f stock-telegram-proxy
   ```
