import { readFile, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";
import { saveScreenshot } from "./screenshot";

it("saves private PNGs in the daemon temp directory without overwriting earlier captures", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=", "base64");
  const files = await Promise.all([saveScreenshot(png), saveScreenshot(png)]);
  try {
    expect(files[0].path).not.toBe(files[1].path);
    for (const { path } of files) {
      expect(dirname(path)).toBe(resolve(tmpdir()));
      expect(await readFile(path)).toEqual(png);
      if (process.platform !== "win32") expect((await stat(path)).mode & 0o077).toBe(0);
    }
  } finally {
    await Promise.all(files.map(file => unlink(file.path)));
  }
});

it("rejects non-PNG input", async () => {
  await expect(saveScreenshot(new Uint8Array(10))).rejects.toThrow("PNG");
});
