# اسکیل‌ها در دیتابیس، با فرمت Agent Skills و بدون اسکریپت

اسکیل‌ها در دیتابیس با نسخه‌بندی ذخیره و از UI ویرایش می‌شوند، ولی فرمتشان (`SKILL.md` با frontmatter: `name`، `description`، `disable-model-invocation`، `user-invocable`، `allowed-tools`، `model`، `argument-hint`، `context`) با استاندارد Agent Skills سازگار است تا ایمپورت و اکسپورت شوند. اسکیل‌ها کد اجرایی ندارند؛ محاسبه‌ها با ابزارهای داخلی انجام می‌شود، چون اجرای کد دلخواه روی سرور ریسک امنیتی بزرگی است.
