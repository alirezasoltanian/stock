import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { createToaster, Toaster } from "./toast";

describe("Toaster", () => {
  it("renders a ToastRegion configured for bottom-end RTL stacking and animation", () => {
    const customToast = createToaster();
    const html = renderToStaticMarkup(<Toaster toaster={customToast} />);

    expect(html).toContain('data-slot="toast-region"');
    expect(html).toContain('data-side="bottom"');
    expect(html).toContain('data-align="end"');
    expect(html).toContain('data-slot="toast-list"');
    expect(html).toContain("h-(--toast-front-height,0px)");
    expect(html).toContain("data-expanded:h-[calc(var(--toast-stack-height,0px)+max(0,var(--toast-count,1)-1)*0.75rem)]");
  });
});
