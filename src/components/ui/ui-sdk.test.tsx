import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker } from "@/components/portfolio/instrument-picker";

describe("shared UI SDK controls", () => {
  it("renders native form controls and keeps file inputs available", () => {
    const markup = renderToStaticMarkup(
      <form>
        <Input aria-label="فایل" name="portfolio" type="file" accept=".xlsx" />
        <Checkbox aria-label="تأیید" checked />
        <Button type="submit">ثبت</Button>
      </form>,
    );

    expect(markup).toContain('type="file"');
    expect(markup).toContain('accept=".xlsx"');
    expect(markup).toContain('aria-checked="true"');
    expect(markup).toContain('type="submit"');
  });

  it("exposes the selected account label and an accessible symbol search in RTL", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <OptionSelect aria-label="حساب" value="mofid" options={[{ value: "mofid", label: "مفید" }]} onValueChange={vi.fn()} />
        <InstrumentPicker value={{ insCode: "1", symbol: "فولاد", name: "فولاد مبارکه" }} onChange={vi.fn()} />
      </div>,
    );

    expect(markup).toContain("مفید");
    expect(markup).toContain('aria-label="حساب"');
    expect(markup).toContain('aria-label="نماد"');
    expect(markup).toContain('value="فولاد — فولاد مبارکه"');
  });
});
