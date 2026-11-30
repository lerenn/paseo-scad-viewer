import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import { bundleScad, findLibraryRoots } from "./files";
import { resolveInside, toRelative } from "./paths";

const CHUNK_BYTES = 384 * 1024;
const RENDER_TIMEOUT_MS = 10 * 60 * 1000;
const FLATPAK_APP = "org.openscad.OpenSCAD";

interface Engine {
  version: string;
  command: string;
  /** Arguments that go before OpenSCAD's own; the flatpak launcher needs sandbox grants. */
  wrap: (grants: { read: string; write: string; libraryPath: string }) => { args: string[]; env: NodeJS.ProcessEnv };
}

let detected: { at: number; engine: Engine | null } | null = null;

/** The installed OpenSCAD: `openscad` on PATH, else the Flathub app. Re-checked every minute. */
export async function detectEngine(): Promise<Engine | null> {
  if (detected && Date.now() - detected.at < 60_000) return detected.engine;
  let engine: Engine | null = null;
  try {
    const { stdout, stderr } = await execCommand("openscad", ["--version"], { timeout: 10_000 });
    engine = {
      version: (stdout || stderr).trim(),
      command: "openscad",
      wrap: ({ libraryPath }) => ({ args: [], env: { ...process.env, OPENSCADPATH: libraryPath } }),
    };
  } catch {
    try {
      const { stdout, stderr } = await execCommand("flatpak", ["run", FLATPAK_APP, "--version"], { timeout: 20_000 });
      engine = {
        version: `${(stdout || stderr).trim()} (flatpak)`,
        command: "flatpak",
        wrap: ({ read, write, libraryPath }) => ({
          args: ["run", `--filesystem=${read}:ro`, `--filesystem=${write}`, `--env=OPENSCADPATH=${libraryPath}`, FLATPAK_APP],
          env: process.env,
        }),
      };
    } catch {
      engine = null;
    }
  }
  detected = { at: Date.now(), engine };
  return engine;
}

interface Result {
  hash: string;
  chunks: Buffer[];
  ms: number;
  log: string;
}
type Job = { state: "running"; startedAt: number; note: string } | { state: "done"; result: Result } | { state: "failed"; message: string; log: string };

const jobs = new Map<string, Job>(); // by file version; insertion order = age
const results = new Map<string, Result>(); // by content hash, for chunk requests
const MAX_KEPT = 6;

function remember<K, V>(map: Map<K, V>, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_KEPT) map.delete(map.keys().next().value as K);
}

async function run(engine: Engine, root: string, input: string, mode: "preview" | "render", job: { note: string }): Promise<Job> {
  const realRoot = await fs.realpath(root);
  const entryAbsolute = await resolveInside(root, input);
  const entry = await toRelative(root, entryAbsolute);
  const libraryPath = (await findLibraryRoots(root, entry)).map((dir) => path.join(realRoot, dir)).join(path.delimiter);
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "scad-viewer-"));
  const out = path.join(outDir, "out.stl");
  const { args: wrapArgs, env } = engine.wrap({ read: realRoot, write: outDir, libraryPath });
  const started = Date.now();
  const log: string[] = [];
  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const child = spawnProcess(
        engine.command,
        [...wrapArgs, entryAbsolute, "--backend=manifold", ...(mode === "preview" ? ["--enable=lazy-union"] : []), "--export-format=binstl", "-o", out],
        { cwd: path.dirname(entryAbsolute), env, stdio: "pipe" },
      );
      const timer = setTimeout(() => child.kill("SIGKILL"), RENDER_TIMEOUT_MS);
      const collect = (chunk: Buffer) => {
        const lines = chunk.toString("utf8").split("\n").filter(Boolean);
        if (log.length < 400) log.push(...lines);
        const last = lines[lines.length - 1];
        if (last) job.note = last.trim().slice(0, 120);
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    const text = log.join("\n").slice(0, 20_000);
    let stl: Buffer | null = null;
    try {
      stl = await fs.readFile(out);
    } catch {
      stl = null;
    }
    if (exitCode !== 0 || !stl || stl.length < 84) {
      const reason = exitCode === null ? "OpenSCAD took longer than 10 minutes" : "OpenSCAD could not render this file";
      return { state: "failed", message: reason, log: text };
    }
    const compressed = gzipSync(stl, { level: 6 });
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < compressed.length; offset += CHUNK_BYTES) chunks.push(compressed.subarray(offset, offset + CHUNK_BYTES));
    const hash = createHash("sha256").update(compressed).digest("hex").slice(0, 16);
    return { state: "done", result: { hash, chunks, ms: Date.now() - started, log: text } };
  } finally {
    await fs.rm(outDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Start the render for the file's current version, or report the one in flight or finished. */
export async function nativeRender(root: string, input: string, mode: "preview" | "render") {
  const engine = await detectEngine();
  const { version } = await bundleScad(root, input);
  if (!engine) return { state: "failed" as const, version, message: "OpenSCAD is not installed on this machine", log: "" };
  const key = `${version}:${mode}`;
  let job = jobs.get(key);
  if (!job) {
    const running = { state: "running" as const, startedAt: Date.now(), note: "Evaluating the model" };
    jobs.set(key, running);
    void run(engine, root, input, mode, running)
      .catch((error): Job => ({ state: "failed", message: error instanceof Error ? error.message : String(error), log: "" }))
      .then((outcome) => {
        if (outcome.state === "done") remember(results, outcome.result.hash, outcome.result);
        remember(jobs, key, outcome);
      });
    job = running;
  }
  if (job.state === "running") return { state: "running" as const, version, elapsedMs: Date.now() - job.startedAt, note: job.note };
  if (job.state === "failed") return { state: "failed" as const, version, message: job.message, log: job.log };
  const { hash, chunks, ms, log } = job.result;
  return { state: "done" as const, version, hash, chunks: chunks.length, ms, log };
}

export function nativeChunk(hash: string, index: number): { base64: string } {
  const result = results.get(hash);
  if (!result) throw new Error("Render expired; reload the viewer");
  const chunk = result.chunks[index];
  if (!chunk) throw new Error("No such chunk");
  return { base64: chunk.toString("base64") };
}
