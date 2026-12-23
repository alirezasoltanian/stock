import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { extractAskUserResult, type AskUserInput } from "@/lib/agent/ask-user";

import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "./questionnaire";

const stockQuestions: AskUserInput["questions"] = [
  {
    id: "symbols",
    type: "multi",
    title: "کدام نمادها بررسی شوند؟",
    allowOther: true,
    options: [
      { id: "folad", label: "فولاد", description: "فولاد مبارکه اصفهان" },
      { id: "femeli", label: "فملی", description: "ملی صنایع مس ایران" },
      { id: "payazd", label: "پیزد", description: "صنایع لاستیکی یزد" },
    ],
  },
];

describe("shadcn Questionnaire", () => {
  it("renders official @shadcn/react Questionnaire with multi-select checkboxes and custom input", () => {
    const html = renderToStaticMarkup(
      <Questionnaire
        shortcuts="numbers"
        items={[
          {
            name: "symbols",
            choices: [{ value: "folad" }, { value: "femeli" }, { value: "payazd" }],
          },
        ]}
      >
        <QuestionnaireItem name="symbols" multiple>
          <QuestionnaireTitle>کدام نمادها بررسی شوند؟</QuestionnaireTitle>
          <QuestionnaireChoices>
            <QuestionnaireChoice value="folad">
              <span>فولاد</span>
              <QuestionnaireChoiceDescription>فولاد مبارکه اصفهان</QuestionnaireChoiceDescription>
            </QuestionnaireChoice>
            <QuestionnaireChoice value="femeli">
              <span>فملی</span>
            </QuestionnaireChoice>
            <QuestionnaireChoice value="payazd">
              <span>پیزد</span>
            </QuestionnaireChoice>
          </QuestionnaireChoices>
          <QuestionnaireInput placeholder="نماد دلخواه…" />
        </QuestionnaireItem>
        <QuestionnaireActions>
          <QuestionnaireSubmit />
        </QuestionnaireActions>
      </Questionnaire>,
    );

    expect(html).toContain('data-slot="questionnaire"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("کدام نمادها بررسی شوند؟");
    expect(html).toContain("فولاد");
    expect(html).toContain("پیزد");
    expect(html).toContain('data-slot="questionnaire-input"');
    expect(html).toContain("ارسال پاسخ");
  });

  it("extracts multi-select subset (2 of 3 stocks) and optional custom input from FormData", () => {
    const formData = new FormData();
    formData.append("symbols", "folad");
    formData.append("symbols", "payazd");

    const result = extractAskUserResult(stockQuestions, formData);
    expect(result.answers.symbols).toEqual({ choices: ["folad", "payazd"] });
    expect(result.summary).toEqual([
      { id: "symbols", question: "کدام نمادها بررسی شوند؟", answer: "فولاد، پیزد" },
    ]);

    const withOther = new FormData();
    withOther.append("symbols", "payazd");
    withOther.append("symbols", "شستا");
    const otherResult = extractAskUserResult(stockQuestions, withOther);
    expect(otherResult.answers.symbols).toEqual({ choices: ["payazd"], other: "شستا" });
    expect(otherResult.summary[0]?.answer).toBe("پیزد، شستا");
  });

  it("marks skipped questions cleanly when FormData has no value for them", () => {
    const result = extractAskUserResult(stockQuestions, new FormData());
    expect(result.answers.symbols).toEqual({ skipped: true });
    expect(result.summary[0]?.answer).toBe("رد شده");
  });
});
