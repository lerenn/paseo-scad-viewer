import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const workspaceId = z.string().min(1);
/** Workspace-relative path of a `.scad` file. The file panel also passes an absolute path inside the workspace. */
const scadPath = z.string().min(1).max(1000);

export const listFilesRpc = defineRpc({
  name: "scad-viewer.file.list.request",
  input: z.object({ workspaceId }),
  output: z.object({
    files: z.array(z.object({ path: scadPath, size: z.number(), mtimeMs: z.number() })),
    truncated: z.boolean(),
  }),
});

/** A cheap check: the version changes when the file or any file it includes changes. */
export const statFileRpc = defineRpc({
  name: "scad-viewer.file.stat.request",
  input: z.object({ workspaceId, path: scadPath }),
  output: z.object({ exists: z.boolean(), version: z.string().nullable() }),
});

export const bundleFileRpc = defineRpc({
  name: "scad-viewer.file.bundle.request",
  input: z.object({ workspaceId, path: scadPath }),
  output: z.object({
    version: z.string(),
    /** Path of the entry file inside `files`. */
    entry: z.string(),
    /** The entry, every `include`/`use` it reaches, and the data files it imports. */
    files: z.array(
      z.object({ path: z.string(), content: z.string(), encoding: z.enum(["utf8", "base64"]) }),
    ),
    warnings: z.array(z.string()),
  }),
});

export const runtimeInfoRpc = defineRpc({
  name: "scad-viewer.runtime.get_info.request",
  input: z.object({}),
  output: z.object({ hash: z.string(), chunks: z.number().int(), bytes: z.number().int() }),
});

export const runtimeChunkRpc = defineRpc({
  name: "scad-viewer.runtime.get_chunk.request",
  input: z.object({ hash: z.string(), index: z.number().int().min(0) }),
  output: z.object({ base64: z.string() }),
});
