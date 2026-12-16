import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";

import { exportSkillMarkdown, parseSkillMarkdown } from "./format";
import {
  buildSkillIndexPrompt,
  getSkillByName,
  importSkillMarkdown,
  installSkillPresets,
  listSkills,
  upsertSkill,
} from "./service";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values([
    { id: "org", name: "o", slug: "o", createdAt: new Date() },
    { id: "other", name: "x", slug: "x", createdAt: new Date() },
  ]);
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
}, 60_000);
afterAll(() => ctx.close());

describe("SKILL.md parser and exporter (ADR 0009)", () => {
  it("parses full Agent Skills frontmatter and round-trips losslessly", () => {
    const raw = `---
name: weekly-audit
description: بررسی هفتگی ریسک و تمرکز پورتفولیو
disable-model-invocation: true
user-invocable: true
allowed-tools:
  - portfolio_overview
  - codal_search
model: light
argument-hint: نام پورتفولیو
context: fork
---

# گام‌ها

۱. وضعیت کل سبد را با portfolio_overview بخوان.
۲. تمرکز صنایع را بررسی کن.`;

    const parsed = parseSkillMarkdown(raw);
    expect(parsed).toMatchObject({
      name: "weekly-audit",
      description: "بررسی هفتگی ریسک و تمرکز پورتفولیو",
      disableModelInvocation: true,
      userInvocable: true,
      allowedTools: ["portfolio_overview", "codal_search"],
      modelRole: "light",
      argumentHint: "نام پورتفولیو",
      contextMode: "fork",
    });

    const exported = exportSkillMarkdown(parsed);
    const reparsed = parseSkillMarkdown(exported);
    expect(reparsed).toEqual(parsed);
  });

  it("rejects malformed frontmatter or invalid skill names", () => {
    expect(() => parseSkillMarkdown("بدون فرانت‌متر")).toThrow(/frontmatter|SKILL\.md/i);
    expect(() => parseSkillMarkdown("---\nname: Bad Name!\ndescription: x\n---\nbody")).toThrow(/نام اسکیل/);
  });
});

describe("skills database service", () => {
  it("versions skills on update, imports SKILL.md, installs presets including skill-creator, and builds prompt index", async () => {
    const added = await installSkillPresets(ws());
    expect(added).toBeGreaterThanOrEqual(3);
    expect(await installSkillPresets(ws())).toBe(0);

    const creator = await getSkillByName(ws(), "skill-creator");
    expect(creator?.name).toBe("skill-creator");

    const v1 = await upsertSkill(ws(), {
      name: "codal-check",
      description: "چک سریع کدال",
      body: "ابتدا codal_search بزن.",
      allowedTools: ["codal_search"],
      contextMode: "inline",
    });
    expect(v1.version).toBe(1);

    const v2 = await importSkillMarkdown(
      ws(),
      `---
name: codal-check
description: چک سریع کدال نسخه دو
allowed-tools: codal_search, instrument_quote
context: fork
---

نسخه جدید دستورالعمل`,
    );
    expect(v2.version).toBe(2);
    expect(v2.contextMode).toBe("fork");
    expect(v2.allowedTools).toEqual(["codal_search", "instrument_quote"]);

    const prompt = await buildSkillIndexPrompt(ws());
    expect(prompt).toContain("skill-creator");
    expect(prompt).toContain("codal-check");

    // Workspace isolation
    expect(await listSkills({ ...ws(), organizationId: "other" })).toEqual([]);
  });
});
