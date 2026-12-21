import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ChatComposerInput } from "@/components/assistant/chat-composer-input";
import { createTokenInputController } from "@/components/ui/token-input";

describe("ChatComposerInput", () => {
  it("renders accessible TokenInput editor and TriggerMenu markup on the server", () => {
    const controller = createTokenInputController();
    const anchorRef = { current: null };
    const html = renderToStaticMarkup(
      <ChatComposerInput
        controller={controller}
        anchorRef={anchorRef}
        placeholder="بپرسید، @ برای ارجاع، / برای دستورها"
        onValueChange={vi.fn<() => void>()}
        onSubmit={vi.fn<() => void>()}
      />,
    );

    expect(html).toContain('role="textbox"');
    expect(html).toContain('aria-multiline="true"');
    expect(html).toContain('aria-label="متن پیام"');
    expect(html).toContain('aria-placeholder="بپرسید، @ برای ارجاع، / برای دستورها"');
    expect(html).toContain('data-slot="token-input-editor"');
  });
});
