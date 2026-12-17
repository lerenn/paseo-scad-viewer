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

/** Whether a desktop OpenSCAD is installed on the daemon machine (it renders faster and handles big models). */
export const engineInfoRpc = defineRpc({
  name: "scad-viewer.engine.info.request",
  input: z.object({}),
  output: z.object({ native: z.string().nullable() }),
});

/** Starts (or polls) a render with the installed OpenSCAD. Idempotent for the same file version. */
/** `preview` exports the evaluated CSG tree for the viewer to draw (fast, like F5 in OpenSCAD); `render` computes one merged mesh. */
export const renderModeSchema = z.enum(["preview", "render"]);

/** Overrides for customizer variables: name to an OpenSCAD literal that the file lists as a choice. */
const overridesSchema = z.record(z.string(), z.string()).optional();

export const paramsRpc = defineRpc({
  name: "scad-viewer.params.request",
  input: z.object({ workspaceId, path: scadPath }),
  output: z.object({
    params: z.array(
      z.object({ name: z.string(), value: z.string(), options: z.array(z.object({ label: z.string(), value: z.string() })) }),
    ),
  }),
});

export const nativeRenderRpc = defineRpc({
  name: "scad-viewer.native.render.request",
  input: z.object({ workspaceId, path: scadPath, mode: renderModeSchema, params: overridesSchema }),
  output: z.discriminatedUnion("state", [
    z.object({ state: z.literal("running"), version: z.string(), elapsedMs: z.number(), note: z.string() }),
    z.object({
      state: z.literal("done"),
      version: z.string(),
      hash: z.string(),
      chunks: z.number().int(),
      ms: z.number(),
      log: z.string(),
    }),
    z.object({ state: z.literal("failed"), version: z.string(), message: z.string(), log: z.string() }),
  ]),
});

export const nativeChunkRpc = defineRpc({
  name: "scad-viewer.native.get_chunk.request",
  input: z.object({ hash: z.string(), index: z.number().int().min(0) }),
  output: z.object({ base64: z.string() }),
});

export const saveScreenshotRpc = defineRpc({
  name: "scad-viewer.screenshot.save",
  input: z.instanceof(Uint8Array),
  output: z.object({ path: z.string() }),
});
