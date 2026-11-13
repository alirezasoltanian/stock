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

چک‌های زنده (به گیت‌وی و MinIO وصل می‌شوند):

```bash
pnpm smoke:ai
pnpm setup:storage
```
