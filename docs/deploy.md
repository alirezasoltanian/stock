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
