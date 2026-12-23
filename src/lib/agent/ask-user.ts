import { z } from "zod";

export const askUserName = "ask_user";

export const askUserDescription =
  "Ask the user 1 to 5 interactive button-based clarifying questions using the Questionnaire UI. Use type='multi' whenever the user may pick multiple options or exclude some (e.g. choosing which stocks to analyze/compare, or splitting across capital sources). Use type='single' only when strictly one choice is valid (e.g. picking one brokerage account). Use allowOther=true if the user may enter a custom choice. Do NOT repeat the options as a text list in your reply.";

const questionOptionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(240).optional(),
});

const questionItemSchema = z.object({
  id: z.string().trim().min(1).max(60),
  type: z.enum(["single", "multi", "text"]),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(300).optional(),
  options: z.array(questionOptionSchema).max(12).optional(),
  allowOther: z.boolean().optional(),
  placeholder: z.string().trim().max(120).optional(),
  required: z.boolean().optional(),
});

export const askUserInput = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  questions: z.array(questionItemSchema).min(1).max(5),
});

export type AskUserInput = z.infer<typeof askUserInput>;

const answerSchema = z.object({
  choices: z.array(z.string()).optional(),
  other: z.string().optional(),
  text: z.string().optional(),
  skipped: z.boolean().optional(),
});

export const askUserResult = z.object({
  dismissed: z.boolean().optional(),
  answers: z.record(z.string(), answerSchema),
  summary: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      answer: z.string(),
    }),
  ),
});

export type AskUserResult = z.infer<typeof askUserResult>;

export function extractAskUserResult(
  questions: AskUserInput["questions"],
  formData: FormData,
): AskUserResult {
  const answers: AskUserResult["answers"] = {};
  const summary: AskUserResult["summary"] = [];

  for (const question of questions) {
    const rawValues = formData
      .getAll(question.id)
      .map((value) => (typeof value === "string" ? value.trim() : ""))
      .filter(Boolean);

    if (rawValues.length === 0) {
      answers[question.id] = { skipped: true };
      summary.push({ id: question.id, question: question.title, answer: "رد شده" });
      continue;
    }

    if (question.type === "text") {
      const text = rawValues.join("، ");
      answers[question.id] = { text };
      summary.push({ id: question.id, question: question.title, answer: text });
      continue;
    }

    const optionMap = new Map((question.options ?? []).map((option) => [option.id, option.label]));
    const choices: string[] = [];
    const customTexts: string[] = [];

    for (const value of rawValues) {
      if (optionMap.has(value)) choices.push(value);
      else customTexts.push(value);
    }

    const other = customTexts.length > 0 ? customTexts.join("، ") : undefined;
    answers[question.id] = {
      ...(choices.length > 0 ? { choices } : {}),
      ...(other ? { other } : {}),
    };

    const labels = choices.map((id) => optionMap.get(id)).filter((label): label is string => Boolean(label));
    if (other) labels.push(other);
    summary.push({
      id: question.id,
      question: question.title,
      answer: labels.length > 0 ? labels.join("، ") : "رد شده",
    });
  }

  return { answers, summary };
}
