import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ReplyForm } from "./reply-form";

it.each([
  { draft: "Thanks for the kind words!", empty: false },
  { draft: "", empty: true },
])("renders the editable reply box (empty: $empty)", ({ draft, empty }) => {
  const action = vi.fn();
  const html = renderToStaticMarkup(
    createElement(ReplyForm, {
      action,
      initialDraft: draft,
      requestDraft: vi.fn(),
      participant: "Viewer",
      demo: false,
      platform: "YouTube",
      comment: true,
    }),
  );

  expect(html).toContain(`>${draft}</textarea>`);
  expect(html).not.toContain("readonly");
  expect(html).toContain("Your reply will be posted publicly on YouTube.");
  if (empty) {
    expect(html).toContain('<button type="submit" disabled=""');
    expect(html).not.toContain("Suggested draft");
  } else {
    expect(html).toContain('<button type="submit" class=');
    expect(html).toContain("Suggested draft. Review before sending.");
  }
  expect(action).not.toHaveBeenCalled();
});
