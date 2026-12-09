import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseDocument } from "yaml";

export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HEADER_BYTES = 8192;
export const DOCUMENT_BYTES = 65536;
const MAX_ENTRIES = 128;
const MAX_PROMPT_CHARS = 32768;
export interface TrustEntry {
  path: string;
  decision: boolean;
}
export interface TrustLookup {
  getEntry(cwd: string): TrustEntry | null;
}
export interface Boundary {
  cwd: string;
  root?: string;
  reason?: string;
}
export interface Guide {
  name: string;
  description: string;
  baseDir: string;
  path: string;
}
export interface Catalog {
  boundary: Boundary;
  guides: Map<string, Guide>;
  diagnostics: string[];
}
export class GuideError extends Error {}

function inside(root: string, path: string): boolean {
  const tail = relative(root, path);
  return (
    tail === "" ||
    (!isAbsolute(tail) && tail !== ".." && !tail.startsWith(".." + sep))
  );
}
function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

/** Pi's public store implements nearest-decision inheritance and canonical paths. */
export async function resolveBoundary(
  cwd: string,
  trusted: boolean,
  store: TrustLookup,
): Promise<Boundary> {
  const current = await realpath(cwd);
  if (!trusted)
    return {
      cwd: current,
      reason: "当前 Pi 会话不信任此目录；extra_tool 未加载。",
    };
  const entry = store.getEntry(current);
  if (!entry)
    return {
      cwd: current,
      reason:
        "没有已保存的信任根目录。请先用 /trust 保存信任决定，再 /reload。",
    };
  if (!entry.decision)
    return {
      cwd: current,
      reason: "最近的已保存信任决定为拒绝；不会越过它查找上层允许。",
    };
  const root = await realpath(entry.path);
  if (!inside(root, current))
    throw new GuideError("Trust root is not an ancestor of cwd");
  return { cwd: current, root };
}

/** Reject symbolic links in the whole resource path, not just its final file. */
export async function checkedPath(
  root: string,
  path: string,
  kind: "directory" | "file",
): Promise<string> {
  const absolute = resolve(path);
  if (!inside(root, absolute))
    throw new GuideError("Guide path escapes trust root");
  const parts = relative(root, absolute).split(sep).filter(Boolean);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink())
      throw new GuideError("Symbolic links in guide paths are not followed");
    const directory = index < parts.length - 1 || kind === "directory";
    if (directory ? !info.isDirectory() : !info.isFile())
      throw new GuideError("Expected a regular guide " + kind);
  }
  if ((await realpath(absolute)) !== absolute)
    throw new GuideError("Guide path changed or escaped through a link");
  return absolute;
}

async function boundedRead(
  root: string,
  path: string,
  bytes: number,
  headerOnly: boolean,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  await checkedPath(root, path, "file");
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (!info.isFile())
      throw new GuideError("Guide must be a regular Markdown file");
    if (!headerOnly && info.size > bytes)
      throw new GuideError(
        `Guide exceeds ${bytes} bytes; split it into referenced Markdown documents`,
      );
    // Discovery reads only a bounded prefix, never the entire guide body.
    const buffer = Buffer.alloc(Math.min(info.size, bytes + 1));
    let length = 0;
    while (length < buffer.length) {
      signal?.throwIfAborted();
      const read = await file.read(
        buffer,
        length,
        buffer.length - length,
        length,
      );
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    const data = buffer.subarray(0, length);
    if (!headerOnly && length > bytes)
      throw new GuideError("Guide grew beyond its size limit");
    await checkedPath(root, path, "file");
    if (headerOnly) {
      const text = data.toString("utf8");
      const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
      if (!front || Buffer.byteLength(front[0]) > HEADER_BYTES)
        throw new GuideError(
          "TOOL.md requires YAML frontmatter within 8192 bytes",
        );
      return front[0];
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } finally {
    await file.close();
  }
}

export function parseGuideHeader(
  text: string,
  expectedName: string,
): { name: string; description: string; body: string } {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match || Buffer.byteLength(match[0]) > HEADER_BYTES)
    throw new GuideError("Missing or oversized YAML frontmatter");
  const doc = parseDocument(match[1], { uniqueKeys: true, strict: true });
  if (doc.errors.length || doc.warnings.length)
    throw new GuideError("Invalid YAML frontmatter");
  let value: unknown;
  try {
    value = doc.toJS({ maxAliasCount: 0 });
  } catch {
    throw new GuideError("YAML aliases are not allowed");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new GuideError("Frontmatter must be an object");
  const { name, description } = value as Record<string, unknown>;
  if (
    typeof name !== "string" ||
    name.length > 80 ||
    !NAME_PATTERN.test(name) ||
    name !== expectedName
  )
    throw new GuideError(
      "name must match its directory's lowercase-hyphenated name (max 80 characters)",
    );
  if (
    typeof description !== "string" ||
    !description.trim() ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(description)
  )
    throw new GuideError("description must be nonempty plain text");
  const short = description.trim().replace(/\s+/g, " ");
  if (short.length > 300)
    throw new GuideError("description exceeds 300 characters");
  return { name, description: short, body: text.slice(match[0].length).trim() };
}

export async function discover(
  boundary: Boundary,
  configDirName = ".pi",
): Promise<Catalog> {
  const catalog: Catalog = { boundary, guides: new Map(), diagnostics: [] };
  const { root, cwd } = boundary;
  if (!root) return catalog;
  const seen = new Set<string>();
  let directory = cwd;
  for (;;) {
    const container = join(directory, configDirName, "extra", "tools");
    try {
      await checkedPath(root, container, "directory");
      const entries = await readdir(container, { withFileTypes: true });
      for (const entry of entries.sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (
          entry.name === "lib" || // Reserved for shared CLI code, not a guide.
          !NAME_PATTERN.test(entry.name) ||
          entry.name.length > 80 ||
          (!entry.isDirectory() && !entry.isSymbolicLink()) ||
          seen.has(entry.name)
        )
          continue;
        // An invalid nearer definition still shadows the ancestor, preventing
        // silent fallback to different instructions under the same name.
        seen.add(entry.name);
        if (seen.size > MAX_ENTRIES)
          throw new GuideError(
            "Catalog exceeds 128 entries; reduce the discovery scope",
          );
        const baseDir = join(container, entry.name),
          path = join(baseDir, "TOOL.md");
        try {
          const metadata = parseGuideHeader(
            await boundedRead(root, path, HEADER_BYTES, true),
            entry.name,
          );
          catalog.guides.set(entry.name, {
            name: metadata.name,
            description: metadata.description,
            baseDir,
            path,
          });
        } catch (error) {
          catalog.diagnostics.push(`${path}: ${message(error)}`);
        }
      }
    } catch (error) {
      if (
        error instanceof GuideError &&
        error.message.startsWith("Catalog exceeds")
      )
        throw error;
      if (!missing(error))
        catalog.diagnostics.push(`${container}: ${message(error)}`);
    }
    if (directory === root) break;
    const parent = dirname(directory);
    if (parent === directory || !inside(root, parent))
      throw new GuideError("Cannot reach saved trust root");
    directory = parent;
  }
  catalog.guides = new Map(
    [...catalog.guides].sort(([a], [b]) => a.localeCompare(b)),
  );
  if (renderCatalog(catalog).length > MAX_PROMPT_CHARS)
    throw new GuideError("Catalog summary exceeds 32768 characters");
  return catalog;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
export function renderCatalog(catalog: Catalog): string {
  if (!catalog.guides.size) return "";
  return [
    "Usage guides for the following extra tools are loaded on demand. Call extra_tool with name when relevant to the task; reuse instructions already in context.",
    ...[...catalog.guides.values()].map(
      (g) => `- ${g.name}: ${escapeXml(g.description)}`,
    ),
  ].join("\n");
}

export interface GuideDocument {
  name: string;
  document: string;
  source: string;
  baseDir: string;
  content: string;
}
export async function readGuide(
  catalog: Catalog,
  name: string,
  document = "TOOL.md",
  signal?: AbortSignal,
): Promise<GuideDocument> {
  if (!catalog.boundary.root)
    throw new GuideError(
      catalog.boundary.reason ?? "No trusted discovery root",
    );
  if (!NAME_PATTERN.test(name)) throw new GuideError("Invalid extra tool name");
  const guide = catalog.guides.get(name);
  if (!guide)
    throw new GuideError(
      `Unknown extra tool: ${name}. Choose a name from <extra_tools>; after adding definitions use /reload.`,
    );
  if (
    !document ||
    isAbsolute(document) ||
    document.includes("\\") ||
    /[\x00-\x1f\x7f]/.test(document) ||
    !document.endsWith(".md") ||
    document
      .split("/")
      .some((p) => !p || p === "." || p === ".." || p.startsWith("."))
  )
    throw new GuideError(
      "document must be a relative Markdown path inside the selected tool directory",
    );
  const path = join(guide.baseDir, document);
  const root = catalog.boundary.root;
  // Revalidate metadata and symlinks on demand. Changed index definitions need a
  // reload; this prevents the displayed name/description from silently drifting.
  const header = parseGuideHeader(
    await boundedRead(root, guide.path, HEADER_BYTES, true, signal),
    name,
  );
  if (header.description !== guide.description)
    throw new GuideError(
      "Tool metadata changed; run /reload before reading its guide",
    );
  const text = await boundedRead(root, path, DOCUMENT_BYTES, false, signal);
  const content =
    document === "TOOL.md" ? parseGuideHeader(text, name).body : text;
  return { name, document, source: path, baseDir: guide.baseDir, content };
}

/** The caller rechecks trust each turn/call; directory enumeration is cached. */
export class CatalogManager {
  private cached?: Catalog;
  private key?: string;
  private store: TrustLookup;
  private configDirName: string;
  constructor(store: TrustLookup, configDirName = ".pi") {
    this.store = store;
    this.configDirName = configDirName;
  }
  async get(cwd: string, trusted: boolean, refresh = false): Promise<Catalog> {
    let boundary: Boundary;
    try {
      boundary = await resolveBoundary(cwd, trusted, this.store);
    } catch {
      this.key = undefined;
      this.cached = undefined;
      return {
        boundary: {
          cwd,
          reason:
            "无法读取信任边界；extra_tool 已停止发现。修复 trust.json 或目录后 /reload。",
        },
        guides: new Map(),
        diagnostics: ["Unable to resolve Pi trust boundary"],
      };
    }
    const key = JSON.stringify(boundary);
    if (!refresh && this.key === key && this.cached) return this.cached;
    this.key = undefined;
    this.cached = undefined;
    let catalog: Catalog;
    try {
      catalog = await discover(boundary, this.configDirName);
    } catch (error) {
      catalog = {
        boundary: {
          ...boundary,
          root: undefined,
          reason: "发现失败；请修复定义后 /reload。",
        },
        guides: new Map(),
        diagnostics: [message(error)],
      };
    }
    this.key = key;
    this.cached = catalog;
    return catalog;
  }
}
