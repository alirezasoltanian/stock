// Calls each model role once through the gateway and prints what came back.
import { Output, generateText } from "ai";
import { z } from "zod";

import { modelFor } from "@/lib/ai/models";

// A solid red 8x8 PNG, enough to prove image input works.
const RED_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";

async function main() {
  for (const role of ["light", "agent"] as const) {
    const { text, usage } = await generateText({ model: modelFor(role), prompt: "فقط بنویس: سلام" });
    console.log(role, JSON.stringify(text.trim()), usage.totalTokens);
  }

  const { output } = await generateText({
    model: modelFor("vision"),
    output: Output.object({ schema: z.object({ color: z.string() }) }),
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "What is the main color of this image? Answer in English, one word." },
          { type: "file", data: Buffer.from(RED_PNG, "base64"), mediaType: "image/png" },
        ],
      },
    ],
  });
  console.log("vision", output);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
