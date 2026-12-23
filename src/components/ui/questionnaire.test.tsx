import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { describeAnswer, Questionnaire, type QuestionnaireQuestion } from "./questionnaire";

const stockMultiQuestion: QuestionnaireQuestion = {
  id: "symbols",
  type: "multi",
  title: "کدام نمادها بررسی شوند؟",
  description: "می‌توانید چند نماد را با هم انتخاب کنید.",
  options: [
    { id: "folad", label: "فولاد", description: "فولاد مبارکه اصفهان" },
    { id: "payazd", label: "پیزد", description: "صنایع لاستیکی یزد" },
    { id: "fsoj", label: "فسوژ", description: "فولاد آلیاژی یزد" },
  ],
  allowOther: true,
};

describe("Questionnaire", () => {
  it("renders multi-select options with checkboxes, Other option, and direct submit for a single question", () => {
    const html = renderToStaticMarkup(
      <Questionnaire title="انتخاب نمادها" questions={[stockMultiQuestion]} />,
    );

    expect(html).toContain('data-slot="questionnaire"');
    expect(html).toContain('role="group"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain("چندانتخابی");
    expect(html).toContain("فولاد");
    expect(html).toContain("پیزد");
    expect(html).toContain("فسوژ");
    expect(html).toContain("سایر");
    expect(html).toContain("ارسال پاسخ");
  });

  it("describes multi-select picks (2 selected, 1 excluded) and renders compact submitted summary", () => {
    const answers = { symbols: { choices: ["folad", "payazd"] } };
    expect(describeAnswer(stockMultiQuestion, answers.symbols)).toBe("فولاد، پیزد");

    const html = renderToStaticMarkup(
      <Questionnaire submitted questions={[stockMultiQuestion]} value={answers} />,
    );
    expect(html).toContain("data-state-submitted");
    expect(html).toContain("پاسخ به ۱ از ۱ پرسش ثبت شد");
    expect(html).toContain("فولاد، پیزد");
    expect(html).not.toContain("فسوژ");
  });

  it("describes custom Other answer alongside selected choices", () => {
    const answers = { symbols: { choices: ["payazd", "__other"], other: "شپنا" } };
    expect(describeAnswer(stockMultiQuestion, answers.symbols)).toBe("پیزد، شپنا");
  });
});
