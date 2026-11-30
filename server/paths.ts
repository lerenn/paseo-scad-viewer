import { promises as fs } from "node:fs";
import path from "node:path";

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathError";
  }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  if (relative === "") return true;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * Resolve a path to a real absolute path guaranteed to sit inside `root` and to be an existing
 * regular file. Accepts a workspace-relative path or an absolute path inside the workspace.
 * Symbolic links that lead outside the workspace are refused.
 */
export async function resolveInside(root: string, input: string): Promise<string> {
  if (typeof input !== "string" || input.length === 0 || input.includes("\0")) throw new PathError("Invalid path");
  const realRoot = await fs.realpath(root);
  const candidate = path.isAbsolute(input) ? path.normalize(input) : path.resolve(realRoot, path.normalize(input));
  let real: string;
  try {
    real = await fs.realpath(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new PathError(`No such file: ${input}`);
    throw error;
  }
  if (!isInside(realRoot, real)) throw new PathError("Path escapes the workspace");
  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new PathError(`Not a file: ${input}`);
  return real;
}

/** Workspace-relative path with forward slashes. */
export async function toRelative(root: string, absolute: string): Promise<string> {
  const realRoot = await fs.realpath(root);
  return path.relative(realRoot, absolute).split(path.sep).join("/");
}
