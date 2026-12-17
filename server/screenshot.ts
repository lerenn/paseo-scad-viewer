import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const signature = [137, 80, 78, 71, 13, 10, 26, 10];

export async function saveScreenshot(bytes: Uint8Array) {
  if (bytes.length > 16 * 1024 * 1024 || !signature.every((value, i) => bytes[i] === value)) {
    throw new Error("Expected a PNG up to 16 MB");
  }
  const path = resolve(tmpdir(), `scad-viewer-${randomUUID()}.png`);
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
  return { path };
}
