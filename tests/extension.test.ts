import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
const entry = import.meta.resolve("@earendil-works/pi-coding-agent");
const { loadExtensions } = await import(
  new URL("./core/extensions/loader.js", entry).href
);
const { createCodemodeToolDefinition } = await import(
  new URL("./extensions/codemode/tool.js", entry).href
);
const source = fileURLToPath(new URL("../src/index.ts", import.meta.url));

test("native loader: direct call without codemode, short catalog, on-demand docs, reload and revocation", async () => {
  const temp = await realpath(
      await mkdtemp(join(tmpdir(), "pi-extra-integration-")),
    ),
    agent = join(temp, "agent"),
    root = join(temp, "project"),
    cwd = join(root, "sub");
  const previous = process.env.PI_CODING_AGENT_DIR;
  try {
    await mkdir(cwd, { recursive: true });
    const store = new ProjectTrustStore(agent);
    store.set(root, true);
    const base = join(root, ".pi/extra/tools/gitlab");
    await mkdir(join(base, "references"), { recursive: true });
    await writeFile(
      join(base, "TOOL.md"),
      "---\nname: gitlab\ndescription: GitLab MR and pipelines\n---\nBODY_SENTINEL: gitlab-cli mr get --repo g/p --mr 12",
    );
    await writeFile(join(base, "references/mr.md"), "MR_DETAIL_SENTINEL");
    process.env.PI_CODING_AGENT_DIR = agent;
    const loaded = await loadExtensions([source], cwd);
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.warnings, []);
    const extension = loaded.extensions[0],
      tool = extension.tools.get("extra_tool").definition;
    assert.equal(extension.tools.size, 1);
    assert.equal(tool.exposure, "direct");
    assert.equal(tool.outputSchema, undefined);
    assert.equal(extension.handlers.has("resources_discover"), false);
    assert.equal(
      extension.handlers.has("project_trust"),
      false,
      "Extension must not approve trust itself",
    );
    let trusted = true;
    const ctx = { cwd, isProjectTrusted: () => trusted, hasUI: false };
    const fire = async (name: string, event: any) => {
      for (const handler of extension.handlers.get(name) ?? [])
        await handler(event, ctx);
    };
    await fire("session_start", {});
    const event = {
      systemPromptOptions: {
        selectedTools: ["read", "bash", "extra_tool"],
        sections: { existing: "unchanged" } as Record<string, string>,
      },
    };
    await fire("before_agent_start", event);
    const initial = JSON.stringify(event);
    assert.match(
      event.systemPromptOptions.sections.extra_tools,
      /- gitlab: GitLab MR and pipelines/,
    );
    assert.doesNotMatch(
      event.systemPromptOptions.sections.extra_tools,
      /BODY_SENTINEL|MR_DETAIL_SENTINEL|--repo/,
    );
    assert.equal(event.systemPromptOptions.sections.existing, "unchanged");
    await fire("before_agent_start", event);
    assert.equal(JSON.stringify(event), initial);
    // This is an ordinary Pi tool invocation: no codemode or discovery/search step.
    const direct = await tool.execute(
      "direct",
      { name: "gitlab" },
      undefined,
      undefined,
      ctx,
    );
    assert.notEqual(direct.isError, true);
    assert.match(direct.content[0].text, /BODY_SENTINEL/);
    assert.doesNotMatch(direct.content[0].text, /MR_DETAIL_SENTINEL/);
    assert.match(direct.content[0].text, new RegExp("Base directory"));
    assert.equal(typeof tool.renderCall, "function");
    assert.equal(typeof tool.renderResult, "function");
    assert.equal(
      direct.content[0].text.slice(direct.details.guideOffset),
      "BODY_SENTINEL: gitlab-cli mr get --repo g/p --mr 12",
    );
    const ref = await tool.execute(
      "ref",
      { name: "gitlab", document: "references/mr.md" },
      undefined,
      undefined,
      ctx,
    );
    assert.match(ref.content[0].text, /MR_DETAIL_SENTINEL/);
    const unknown = await tool.execute(
      "missing",
      { name: "jira" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(unknown.isError, true);
    const jira = join(root, ".pi/extra/tools/jira");
    await mkdir(jira);
    await writeFile(
      join(jira, "TOOL.md"),
      "---\nname: jira\ndescription: Jira issues\n---\nJira usage",
    );
    await fire("before_agent_start", event);
    assert.doesNotMatch(
      event.systemPromptOptions.sections.extra_tools,
      /- jira:/,
    );
    await fire("session_start", { reason: "reload" });
    await fire("before_agent_start", event);
    assert.match(event.systemPromptOptions.sections.extra_tools, /- jira:/);
    event.systemPromptOptions.selectedTools = ["read", "bash"];
    await fire("before_agent_start", event);
    assert.equal(event.systemPromptOptions.sections.extra_tools, undefined);
    event.systemPromptOptions.selectedTools.push("extra_tool");
    await fire("before_agent_start", event);
    assert.ok(event.systemPromptOptions.sections.extra_tools);
    trusted = false;
    await fire("before_agent_start", event);
    assert.equal(event.systemPromptOptions.sections.extra_tools, undefined);
    assert.equal(
      (
        await tool.execute(
          "denied",
          { name: "gitlab" },
          undefined,
          undefined,
          ctx,
        )
      ).isError,
      true,
    );
    trusted = true;
    store.set(root, false);
    assert.equal(
      (
        await tool.execute(
          "revoked",
          { name: "gitlab" },
          undefined,
          undefined,
          ctx,
        )
      ).isError,
      true,
    );
    store.set(root, true);
    const code = createCodemodeToolDefinition();
    const callable = [{ ...tool, execute: undefined }];
    const prepare = (mode: string) =>
      createCodemodeToolDefinition({ getMode: () => mode }).prepareLoadout({
        declared: [tool, code],
        callable,
        registered: [tool, code],
        getExposure: (n: string) =>
          n === "extra_tool" ? "direct" : "model-only",
        getNamespace: () => undefined,
        getPromptGuidelines: () => [],
      });
    assert.ok(!prepare("on").hiddenDeclarations.includes("extra_tool"));
    assert.ok(prepare("only").hiddenDeclarations.includes("extra_tool"));
    // Real QuickJS script invokes the same ordinary tool; result is its Markdown string.
    const executed: string[] = [];
    const result = await code.execute(
      "code",
      {
        code: 'const guide = await tools.extra_tool({name:"gitlab"}); if (!guide.includes("BODY_SENTINEL")) throw Error("Missing guide"); return "CODEMODE_OK";',
      },
      AbortSignal.timeout(15000),
      undefined,
      {
        ...ctx,
        tools: [tool],
        sessionManager: { getBranch: () => [] },
        executeTool: async (name: string, args: any, options: any) => {
          executed.push(name);
          const result = await tool.execute(
            "nested",
            args,
            options.signal,
            undefined,
            ctx,
          );
          return {
            toolCall: { id: "code/1", name, arguments: args },
            result,
            isError: result.isError === true,
          };
        },
      },
    );
    const output = result.content
      .filter((c: any) => c.type === "text")
      .map((c: any) => c.text)
      .join("\n");
    assert.notEqual(result.isError, true, output);
    assert.match(output, /CODEMODE_OK/);
    assert.deepEqual(executed, ["extra_tool"]);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(temp, { recursive: true, force: true });
  }
});
