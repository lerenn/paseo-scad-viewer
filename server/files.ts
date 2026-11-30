import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isScadFileName } from "../shared/formats";
import { PathError, resolveInside, toRelative } from "./paths";

const MAX_LIST = 500;
const MAX_FILES = 100;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".hg", ".svn", "dist", "build", ".dev"]);
const DATA_EXTENSIONS = new Set([".stl", ".off", ".dxf", ".svg", ".dat", ".png", ".3mf", ".amf", ".obj", ".csv", ".json"]);

export interface ScadFile {
  path: string;
  size: number;
  mtimeMs: number;
}

export async function listScad(root: string): Promise<{ files: ScadFile[]; truncated: boolean }> {
  const realRoot = await fs.realpath(root);
  const files: ScadFile[] = [];
  let truncated = false;
  async function walk(dir: string, depth: number): Promise<void> {
    if (truncated || depth > 12) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (truncated) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) await walk(full, depth + 1);
      } else if (entry.isFile() && isScadFileName(entry.name)) {
        if (files.length >= MAX_LIST) {
          truncated = true;
          return;
        }
        const stat = await fs.stat(full);
        files.push({ path: path.relative(realRoot, full).split(path.sep).join("/"), size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  }
  await walk(realRoot, 0);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { files, truncated };
}

/** Paths named by `include <..>`, `use <..>` and data-file strings in OpenSCAD source, without comments. */
export function referencedPaths(source: string): { scad: string[]; data: string[] } {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const scad = [...code.matchAll(/\b(?:include|use)\s*<([^>\n]+)>/g)].map((m) => m[1]!.trim());
  const data = [...code.matchAll(/"([^"\n]+)"/g)]
    .map((m) => m[1]!)
    .filter((value) => DATA_EXTENSIONS.has(path.extname(value).toLowerCase()) && !/^[a-z]+:/i.test(value));
  return { scad, data };
}

export interface Bundle {
  version: string;
  entry: string;
  files: { path: string; content: string; encoding: "utf8" | "base64" }[];
  warnings: string[];
}

/**
 * The entry file plus everything it pulls in, read from inside the workspace. Paths are
 * workspace-relative, so the viewer can mirror the same layout in its virtual file system.
 * Files outside the workspace and missing files are skipped with a warning, never read.
 */
export async function bundleScad(root: string, input: string): Promise<Bundle> {
  const entryAbsolute = await resolveInside(root, input);
  if (!isScadFileName(path.basename(entryAbsolute))) throw new PathError("Only .scad files can be viewed");
  const entry = await toRelative(root, entryAbsolute);
  const files = new Map<string, { content: string; encoding: "utf8" | "base64" }>();
  const warnings: string[] = [];
  let total = 0;
  const hash = createHash("sha1");

  async function add(relative: string, isScad: boolean): Promise<void> {
    if (files.has(relative) || files.size >= MAX_FILES) {
      if (files.size >= MAX_FILES && !files.has(relative)) warnings.push(`Too many files; skipped ${relative}`);
      return;
    }
    let absolute: string;
    try {
      absolute = await resolveInside(root, relative);
    } catch (error) {
      warnings.push(`${relative}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const buffer = await fs.readFile(absolute);
    total += buffer.length;
    if (total > MAX_TOTAL_BYTES) {
      warnings.push(`Size limit reached; skipped ${relative}`);
      return;
    }
    hash.update(relative).update("\0").update(buffer).update("\0");
    if (!isScad) {
      files.set(relative, { content: buffer.toString("base64"), encoding: "base64" });
      return;
    }
    const content = buffer.toString("utf8");
    files.set(relative, { content, encoding: "utf8" });
    const dir = path.posix.dirname(relative);
    const refs = referencedPaths(content);
    for (const ref of refs.scad) {
      if (path.posix.isAbsolute(ref)) continue;
      // OpenSCAD looks next to the including file first, then in its library paths.
      const next = path.posix.normalize(path.posix.join(dir, ref));
      if (next.startsWith("..")) {
        warnings.push(`${ref}: outside the workspace`);
        continue;
      }
      await add(next, true);
    }
    for (const ref of refs.data) {
      if (path.posix.isAbsolute(ref)) continue;
      const next = path.posix.normalize(path.posix.join(dir, ref));
      if (next.startsWith("..")) continue;
      const before = warnings.length;
      await add(next, false);
      // A string that only looks like a file name is not an error.
      if (warnings.length > before && warnings[warnings.length - 1]!.includes("No such file")) warnings.pop();
    }
  }

  await add(entry, true);
  return {
    version: hash.digest("hex").slice(0, 16),
    entry,
    files: [...files].map(([filePath, value]) => ({ path: filePath, ...value })),
    warnings,
  };
}
