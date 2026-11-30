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

/** Folders, next to the entry or in any parent up to the workspace root, that hold OpenSCAD libraries. */
const LIBRARY_DIRS = ["lib", "libraries", "build/lib"];
/** Where the viewer's OpenSCAD looks for libraries. */
const LIBRARY_MOUNT = "libraries";

async function isDirectory(root: string, relative: string): Promise<boolean> {
  try {
    return (await fs.stat(path.join(await fs.realpath(root), relative))).isDirectory();
  } catch {
    return false;
  }
}

/** Library folders (workspace-relative), nearest first, for a workspace-relative entry file. */
export async function findLibraryRoots(root: string, entry: string): Promise<string[]> {
  const roots: string[] = [];
  for (let dir = path.posix.dirname(entry); ; dir = path.posix.dirname(dir)) {
    for (const lib of LIBRARY_DIRS) {
      const candidate = dir === "." ? lib : `${dir}/${lib}`;
      if (await isDirectory(root, candidate)) roots.push(candidate);
    }
    if (dir === "." || dir === "/") break;
  }
  return roots;
}

/**
 * The entry file plus everything it pulls in, read from inside the workspace. Workspace files keep
 * their workspace-relative path so relative includes keep working. Libraries (found like OpenSCAD's
 * OPENSCADPATH, in `lib`, `libraries` or `build/lib` next to the entry or any parent folder) are
 * mounted under `libraries/`. Nothing outside the workspace is read; problems become warnings.
 */
export async function bundleScad(root: string, input: string): Promise<Bundle> {
  const entryAbsolute = await resolveInside(root, input);
  if (!isScadFileName(path.basename(entryAbsolute))) throw new PathError("Only .scad files can be viewed");
  const entry = await toRelative(root, entryAbsolute);
  const files = new Map<string, { content: string; encoding: "utf8" | "base64" }>();
  const warnings: string[] = [];
  let total = 0;
  const hash = createHash("sha1");

  const libraryRoots = await findLibraryRoots(root, entry);

  /** Where a file lives in the workspace, and the path it gets in the viewer's file system. */
  interface Source {
    real: string;
    fsPath: string;
    library: string | null;
  }

  async function read(source: Source, isScad: boolean): Promise<void> {
    if (files.has(source.fsPath)) return;
    if (files.size >= MAX_FILES) {
      warnings.push(`Too many files; skipped ${source.real}`);
      return;
    }
    const absolute = await resolveInside(root, source.real);
    const buffer = await fs.readFile(absolute);
    total += buffer.length;
    if (total > MAX_TOTAL_BYTES) {
      warnings.push(`Size limit reached; skipped ${source.real}`);
      return;
    }
    hash.update(source.fsPath).update("\0").update(buffer).update("\0");
    if (!isScad) {
      files.set(source.fsPath, { content: buffer.toString("base64"), encoding: "base64" });
      return;
    }
    const content = buffer.toString("utf8");
    files.set(source.fsPath, { content, encoding: "utf8" });
    const refs = referencedPaths(content);
    for (const ref of refs.scad) await follow(source, ref, true);
    for (const ref of refs.data) await follow(source, ref, false);
  }

  async function follow(from: Source, ref: string, isScad: boolean): Promise<void> {
    if (path.posix.isAbsolute(ref)) return;
    const base = path.posix.dirname(from.real);
    const next = path.posix.normalize(path.posix.join(base, ref));
    // Next to the including file first, then in the library folders, as OpenSCAD does.
    const candidates: Source[] = [];
    if (!next.startsWith("..")) {
      candidates.push({
        real: next,
        fsPath: from.library ? path.posix.normalize(path.posix.join(path.posix.dirname(from.fsPath), ref)) : next,
        library: from.library,
      });
    }
    for (const lib of libraryRoots) {
      const real = path.posix.normalize(path.posix.join(lib, ref));
      if (!real.startsWith("..")) candidates.push({ real, fsPath: path.posix.normalize(`${LIBRARY_MOUNT}/${ref}`), library: lib });
    }
    for (const candidate of candidates) {
      try {
        await resolveInside(root, candidate.real);
      } catch {
        continue;
      }
      await read(candidate, isScad);
      return;
    }
    // A string that only looks like a data file is not an error; a missing include is.
    if (isScad) warnings.push(`Can't find ${ref} (included from ${from.real})`);
  }

  await read({ real: entry, fsPath: entry, library: null }, true);
  return {
    version: hash.digest("hex").slice(0, 16),
    entry,
    files: [...files].map(([filePath, value]) => ({ path: filePath, ...value })),
    warnings,
  };
}
