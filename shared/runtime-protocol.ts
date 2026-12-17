import { z } from "zod";

export const colorSchemeSchema = z.enum(["light", "dark"]);

const fileSchema = z.object({ path: z.string(), content: z.string(), encoding: z.enum(["utf8", "base64"]) });

/** Messages the panel (parent window) sends to the viewer iframe. */
export const toRuntimeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("render"), mode: z.enum(["preview", "render"]), params: z.record(z.string(), z.string()).optional(), entry: z.string(), files: z.array(fileSchema), theme: colorSchemeSchema }),
  /** A model already compiled by the OpenSCAD installed on the daemon machine: a binary STL. */
  z.object({ type: z.literal("model"), stl: z.instanceof(ArrayBuffer), ms: z.number(), log: z.string(), theme: colorSchemeSchema }),
  /** An OpenSCAD CSG tree (preview mode), compiled by the daemon. */
  z.object({ type: z.literal("csg"), text: z.string(), ms: z.number(), log: z.string(), theme: colorSchemeSchema }),
  z.object({ type: z.literal("shareState"), busy: z.boolean(), multiple: z.boolean() }),
  z.object({ type: z.literal("markup"), action: z.enum(["start", "capture"]) }),
  z.object({ type: z.literal("theme"), theme: colorSchemeSchema }),
]);
export type ToRuntime = z.infer<typeof toRuntimeSchema>;

/** Messages the viewer iframe sends to the panel. */
export const fromRuntimeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("share"), choose: z.boolean() }),
  z.object({ type: z.literal("drawingEnded") }),
  z.object({ type: z.literal("screenshot"), png: z.string().startsWith("data:image/png;base64,").nullable() }),
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("rendering") }),
  z.object({ type: z.literal("rendered"), triangles: z.number(), ms: z.number(), log: z.string() }),
  z.object({ type: z.literal("failed"), message: z.string(), log: z.string() }),
]);
export type FromRuntime = z.infer<typeof fromRuntimeSchema>;
