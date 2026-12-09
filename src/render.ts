import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import {
  Container,
  Markdown,
  Spacer,
  Text,
  replaceControlCharacters,
  stripTerminalSequences,
  truncateToWidth,
  type Component,
} from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";

export interface GuideDetails {
  name?: string;
  document?: string;
  source?: string;
  guideOffset?: number;
}
interface Result {
  content: readonly { type: string; text?: string }[];
  details?: GuideDetails;
  isError?: boolean;
}

function safeLabel(text: string): string {
  return replaceControlCharacters(stripTerminalSequences(text)).replace(
    /[\r\n\t]/g,
    " ",
  );
}
function singleLine(text: () => string): Component {
  return {
    render: (width) => [truncateToWidth(text(), Math.max(0, width))],
    invalidate() {},
  };
}
export function countGuideLines(text: string): number {
  return text
    ? text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length
    : 0;
}
export function guideBody(result: Result): string {
  const text = result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
  const offset = result.details?.guideOffset;
  if (Number.isInteger(offset) && offset! >= 0 && offset! <= text.length)
    return text.slice(offset);
  // Older persisted results predate guideOffset. Remove only our exact metadata
  // envelope, not a document heading; never derive status text from headings.
  return text.replace(
    /^# [^\n]+\n\nSource: [^\n]+\nBase directory for relative paths: [^\n]+\n\n/,
    "",
  );
}
function shortSource(source: string, cwd: string): string {
  const local = relative(cwd, source);
  if (
    local &&
    !isAbsolute(local) &&
    local !== ".." &&
    !local.startsWith(".." + sep)
  )
    return local;
  const home = homedir();
  return source.startsWith(home + sep)
    ? "~" + source.slice(home.length)
    : source;
}
export function renderExtraCall(
  args: { name?: string; document?: string },
  theme: Theme,
): Component {
  return singleLine(() => {
    const parts = [theme.fg("toolTitle", theme.bold("extra_tool"))];
    if (args.name) parts.push(theme.fg("accent", safeLabel(args.name)));
    if (args.document && args.document !== "TOOL.md")
      parts.push(theme.fg("muted", safeLabel(args.document)));
    return parts.join(theme.fg("dim", " · "));
  });
}
export function renderExtraResult(
  result: Result,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  context: { isError: boolean; cwd: string },
): Component {
  if (context.isError || result.isError) {
    const text =
      result.content
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n") || "读取失败";
    return options.expanded
      ? new Text(theme.fg("error", "✗ " + safeLabel(text)), 0, 0)
      : singleLine(() => theme.fg("error", "✗ " + safeLabel(text)));
  }
  if (options.isPartial) return singleLine(() => theme.fg("muted", "读取中…"));
  const body = guideBody(result);
  const status = () =>
    theme.fg("success", "✓ 已读取") +
    theme.fg("muted", ` · ${countGuideLines(body)} 行`);
  if (!options.expanded) return singleLine(status);
  const container = new Container();
  container.addChild(singleLine(status));
  if (body) {
    container.addChild(new Spacer(1));
    container.addChild(new Markdown(body, 0, 0, getMarkdownTheme()));
  }
  if (result.details?.source) {
    const source = safeLabel(shortSource(result.details.source, context.cwd));
    container.addChild(new Spacer(1));
    container.addChild(singleLine(() => theme.fg("dim", "来源 · " + source)));
  }
  return container;
}
