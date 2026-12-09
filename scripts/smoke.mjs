// Start a real, isolated Pi process. No model calls, real credentials or user config changes.
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
const root = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(
  new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")),
);
const temp = await realpath(await mkdtemp(join(tmpdir(), "pi-extra-smoke-")));
try {
  const agent = join(temp, "agent"),
    project = join(temp, "project"),
    cwd = join(project, "repo"),
    report = join(temp, "report.json");
  await mkdir(join(agent, "extensions"), { recursive: true });
  await mkdir(cwd, { recursive: true });
  // Same global auto-discovery installation layout used on the user's machine.
  await symlink(root, join(agent, "extensions", "extra-tools"));
  new ProjectTrustStore(agent).set(project, true);
  const definition = join(project, ".pi/extra/tools/example");
  await mkdir(definition, { recursive: true });
  await writeFile(
    join(definition, "TOOL.md"),
    "---\nname: example\ndescription: Test-only example capability\n---\nExample guide, no executable code.",
  );
  const inspector = join(temp, "inspector.ts");
  await writeFile(
    inspector,
    `import { writeFile } from "node:fs/promises";
export default function(pi) {
  pi.registerCommand("extra-smoke", {description:"Offline extension smoke",handler:async(_args,ctx)=>{
    const matches=pi.getAllTools().filter(t=>t.name==="extra_tool");
    await writeFile(${JSON.stringify(report)},JSON.stringify({toolCount:matches.length,exposure:matches[0]?.exposure,active:pi.getActiveTools().includes("extra_tool"),codemodeActive:pi.getActiveTools().includes("codemode"),skillCount:ctx.getSystemPromptOptions().skills?.length??0,projectTrusted:ctx.isProjectTrusted()}));
    ctx.shutdown();
  }});
}`,
  );
  const child = spawn(
    process.execPath,
    [
      cli,
      "--mode",
      "rpc",
      "--no-session",
      "--offline",
      "--no-skills",
      "--no-mcp",
      "--agent-dir",
      agent,
      "-e",
      inspector,
    ],
    {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PI_CODING_AGENT_DIR: agent },
    },
  );
  let stderr = "",
    stdout = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d).slice(-20000);
  });
  child.stdout.on("data", (d) => {
    stdout = (stdout + d).slice(-20000);
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
  try {
    child.stdin.write(
      JSON.stringify({ id: "smoke", type: "prompt", message: "/extra-smoke" }) +
        "\n",
    );
    const code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    assert.equal(code, 0, stderr + stdout);
    const result = JSON.parse(await readFile(report, "utf8"));
    assert.deepEqual(result, {
      toolCount: 1,
      exposure: "direct",
      active: true,
      codemodeActive: false,
      skillCount: 0,
      projectTrusted: true,
    });
    console.log(JSON.stringify({ realPiAutodiscovery: "ok", ...result }));
  } finally {
    clearTimeout(timer);
    child.stdin.end();
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
