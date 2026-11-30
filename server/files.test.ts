import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bundleScad, listScad, referencedPaths } from "./files";

async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), "scad-"));
  await mkdir(path.join(root, "lib"));
  await writeFile(path.join(root, "main.scad"), 'use <lib/a.scad>\n// include <ignored.scad>\ninclude <../outside.scad>\nimport("part.stl");\na();');
  await writeFile(path.join(root, "lib/a.scad"), "include <b.scad>\nmodule a(){cube(1);}");
  await writeFile(path.join(root, "lib/b.scad"), "x=1;");
  await writeFile(path.join(root, "part.stl"), "solid");
  return root;
}

describe("scad files", () => {
  it("finds references outside comments", () => {
    expect(referencedPaths('include <a.scad>\n// use <b.scad>\nimport("x.stl");')).toEqual({ scad: ["a.scad"], data: ["x.stl"] });
  });
  it("lists scad files", async () => {
    const { files } = await listScad(await workspace());
    expect(files.map((f) => f.path).sort()).toEqual(["lib/a.scad", "lib/b.scad", "main.scad"]);
  });
  it("bundles includes relative to the including file and flags escapes", async () => {
    const bundle = await bundleScad(await workspace(), "main.scad");
    expect(bundle.files.map((f) => f.path).sort()).toEqual(["lib/a.scad", "lib/b.scad", "main.scad", "part.stl"]);
    expect(bundle.warnings.some((w) => w.includes("outside"))).toBe(true);
  });
  it("finds libraries in build/lib and mounts them under libraries/", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "scad-"));
    await mkdir(path.join(root, "build/lib/tool/core"), { recursive: true });
    await mkdir(path.join(root, "build/lib/BOSL2"), { recursive: true });
    await mkdir(path.join(root, "a/b"), { recursive: true });
    await writeFile(path.join(root, "a/b/rack.scad"), "include <tool/core/main.scad>");
    await writeFile(path.join(root, "build/lib/tool/core/main.scad"), "include <../util.scad>\ninclude <BOSL2/std.scad>");
    await writeFile(path.join(root, "build/lib/tool/util.scad"), "u=1;");
    await writeFile(path.join(root, "build/lib/BOSL2/std.scad"), "s=1;");
    const bundle = await bundleScad(root, "a/b/rack.scad");
    expect(bundle.files.map((f) => f.path).sort()).toEqual(["a/b/rack.scad", "libraries/BOSL2/std.scad", "libraries/tool/core/main.scad", "libraries/tool/util.scad"]);
    expect(bundle.warnings).toEqual([]);
  });
  it("refuses paths outside the workspace", async () => {
    await expect(bundleScad(await workspace(), "../etc/passwd")).rejects.toThrow();
  });
});
