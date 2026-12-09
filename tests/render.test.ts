import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  countGuideLines,
  guideBody,
  renderExtraCall,
  renderExtraResult,
} from "../src/render.ts";

const themeModule = await import(
  new URL(
    "./modes/interactive/theme/theme.js",
    import.meta.resolve("@earendil-works/pi-coding-agent"),
  ).href
);
initTheme("dark", false);
const theme = themeModule.theme;
const plain = (
  component: { render(width: number): readonly string[] },
  width = 120,
) => component.render(width).map(stripTerminalSequences).join("\n");
const body = "# GitLab 访问\n\n常用操作\n\n```bash\ngitlab-cli auth\n```";
const source = "/workspace/.pi/extra/tools/gitlab-cli/TOOL.md";
const prefix = `# gitlab-cli\n\nSource: ${source}\nBase directory for relative paths: /workspace/.pi/extra/tools/gitlab-cli\n\n`;
const result = {
  content: [{ type: "text", text: prefix + body }],
  details: {
    name: "gitlab-cli",
    document: "TOOL.md",
    source,
    guideOffset: prefix.length,
  },
};
const ctx = { cwd: "/workspace", isError: false };

test("default TOOL.md is omitted whether implicit or explicit", () => {
  for (const args of [
    { name: "gitlab-cli" },
    { name: "gitlab-cli", document: "TOOL.md" },
  ])
    assert.equal(
      plain(renderExtraCall(args, theme)),
      "extra_tool · gitlab-cli",
    );
});
test("reference document uses middle-dot separators", () => {
  assert.equal(
    plain(
      renderExtraCall(
        { name: "gitlab-cli", document: "references/mr.md" },
        theme,
      ),
    ),
    "extra_tool · gitlab-cli · references/mr.md",
  );
});
test("partial args do not print undefined or default filename", () => {
  assert.equal(plain(renderExtraCall({}, theme)), "extra_tool");
});
test("collapsed result is exactly read status and body line count", () => {
  assert.equal(
    plain(
      renderExtraResult(
        result,
        { expanded: false, isPartial: false },
        theme,
        ctx,
      ),
    ),
    "✓ 已读取 · 7 行",
  );
  assert.equal(
    plain(
      renderExtraResult(
        {
          ...result,
          content: [
            {
              type: "text",
              text: prefix + body.replace("GitLab 访问", "Unrelated heading"),
            },
          ],
        },
        { expanded: false, isPartial: false },
        theme,
        ctx,
      ),
    ),
    "✓ 已读取 · 7 行",
  );
});
test("expanded result renders Markdown body once, no metadata envelope", () => {
  const text = plain(
    renderExtraResult(result, { expanded: true, isPartial: false }, theme, ctx),
  );
  assert.match(text, /✓ 已读取 · 7 行/);
  assert.match(text, /GitLab 访问/);
  assert.match(text, /gitlab-cli auth/);
  assert.equal(text.match(/GitLab 访问/g)?.length, 1);
  assert.doesNotMatch(text, /Source:|Base directory|# gitlab-cli/);
  assert.match(text, /来源 · \.pi\/extra\/tools\/gitlab-cli\/TOOL.md/);
});
test("rendering does not alter model-facing result", () => {
  const snapshot = JSON.stringify(result);
  renderExtraResult(
    result,
    { expanded: true, isPartial: false },
    theme,
    ctx,
  ).render(60);
  renderExtraResult(
    result,
    { expanded: false, isPartial: false },
    theme,
    ctx,
  ).render(60);
  assert.equal(JSON.stringify(result), snapshot);
  assert.equal(guideBody(result), body);
});
test("old persisted results without guideOffset render consistently", () => {
  const old = {
    ...result,
    details: { name: "gitlab-cli", document: "TOOL.md", source },
  };
  assert.equal(guideBody(old), body);
  assert.equal(
    plain(
      renderExtraResult(old, { expanded: false, isPartial: false }, theme, ctx),
    ),
    "✓ 已读取 · 7 行",
  );
});
test("line counts preserve blanks, handle CRLF, empty and trailing newline", () => {
  assert.equal(countGuideLines(""), 0);
  assert.equal(countGuideLines("a\n"), 1);
  assert.equal(countGuideLines("a\r\n\r\nb\r\n"), 3);
  assert.equal(countGuideLines("a\n\n"), 2);
});
test("errors and partial results do not claim successful read", () => {
  const error = {
    content: [{ type: "text", text: "Unknown extra tool" }],
    details: {},
    isError: true,
  };
  assert.equal(
    plain(
      renderExtraResult(
        error,
        { expanded: false, isPartial: false },
        theme,
        ctx,
      ),
    ),
    "✗ Unknown extra tool",
  );
  assert.equal(
    plain(
      renderExtraResult(
        result,
        { expanded: false, isPartial: true },
        theme,
        ctx,
      ),
    ),
    "读取中…",
  );
  assert.match(
    plain(
      renderExtraResult(
        error,
        { expanded: true, isPartial: false },
        theme,
        ctx,
      ),
    ),
    /✗/,
  );
});
test("headers, statuses and expanded Markdown fit narrow and resized widths", () => {
  const components = [
    renderExtraCall(
      { name: "gitlab-cli", document: "references/很长的文档名.md" },
      theme,
    ),
    renderExtraResult(
      result,
      { expanded: false, isPartial: false },
      theme,
      ctx,
    ),
    renderExtraResult(result, { expanded: true, isPartial: false }, theme, ctx),
  ];
  for (const component of components)
    for (const width of [12, 24, 80, 24]) {
      component.invalidate();
      for (const line of component.render(width))
        assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    }
});
