import {
  CONFIG_DIR_NAME,
  getAgentDir,
  ProjectTrustStore,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { renderExtraCall, renderExtraResult } from "./render.ts";
import {
  CatalogManager,
  readGuide,
  renderCatalog,
  type Catalog,
} from "./catalog.ts";

export default function extraTool(pi: ExtensionAPI) {
  const manager = new CatalogManager(
    new ProjectTrustStore(getAgentDir()),
    CONFIG_DIR_NAME,
  );
  let lastWarning = "";
  async function catalogFor(
    ctx: ExtensionContext,
    refresh = false,
  ): Promise<Catalog> {
    const catalog = await manager.get(ctx.cwd, ctx.isProjectTrusted(), refresh);
    const warning = catalog.diagnostics.length
      ? `extra_tool: ${catalog.diagnostics.length} 个发现问题。${catalog.diagnostics.slice(0, 3).join("\n")}`
      : "";
    if (warning && warning !== lastWarning && ctx.hasUI)
      ctx.ui.notify(warning, "warning");
    lastWarning = warning;
    return catalog;
  }
  pi.on("session_start", async (_event, ctx) => {
    await catalogFor(ctx, true);
  });
  pi.on("before_agent_start", async (event, ctx) => {
    const { sections, selectedTools } = event.systemPromptOptions;
    // mode=only hides the declaration but keeps extra_tool selected/callable.
    // An explicit --exclude-tools extra_tool should remove its catalog too.
    if (!selectedTools.includes("extra_tool")) {
      delete sections.extra_tools;
      return;
    }
    const text = renderCatalog(await catalogFor(ctx));
    if (text) sections.extra_tools = text;
    else delete sections.extra_tools;
  });
  pi.registerTool({
    name: "extra_tool",
    label: "Extra tool",
    description:
      "Read the Markdown usage guide for a tool listed in <extra_tools> (read-only documentation; does not execute actions).",
    promptSnippet: "Read usage guides for extra tools on demand",
    exposure: "direct",
    renderCall: renderExtraCall,
    renderResult: renderExtraResult,
    parameters: Type.Object(
      {
        name: Type.String({
          pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          maxLength: 80,
          description: "Tool name from <extra_tools>",
        }),
        document: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "Relative Markdown path referenced by the guide; defaults to TOOL.md",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async execute(_id, args, signal, _onUpdate, ctx) {
      try {
        signal?.throwIfAborted();
        const catalog = await catalogFor(ctx);
        const result = await readGuide(
          catalog,
          args.name,
          args.document,
          signal,
        );
        const prefix = `# ${result.name}\n\nSource: ${result.source}\nBase directory for relative paths: ${result.baseDir}\n\n`;
        return {
          content: [
            {
              type: "text",
              text: prefix + result.content,
            },
          ],
          details: {
            name: result.name,
            document: result.document,
            source: result.source,
            guideOffset: prefix.length,
          },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error
                  ? error.message
                  : "Unable to read extra tool guide",
            },
          ],
          details: {},
          isError: true,
        };
      }
    },
  });
}
