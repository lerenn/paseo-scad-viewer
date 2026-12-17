import { createMarkup } from "./markup";
import OpenSCAD from "../vendor/openscad/openscad.js";
import wasmBinary from "../vendor/openscad/openscad.wasm";
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  GridHelper,
  Mesh,
  Object3D,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { parseCsg } from "./csg";
import { buildPreview } from "./preview";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { fromRuntimeSchema, toRuntimeSchema, type FromRuntime } from "../shared/runtime-protocol";

// Runs inside a sandboxed iframe. OpenSCAD compiles the model to STL in WebAssembly, three.js shows it.
const post = (message: FromRuntime) => parent.postMessage(fromRuntimeSchema.parse(message), "*");

const root = document.getElementById("root")!;
root.style.cssText = "position:fixed;inset:0;overflow:hidden;font:12px system-ui,sans-serif";
const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
root.appendChild(renderer.domElement);
const overlay = document.createElement("div");
overlay.style.cssText = "position:absolute;left:8px;bottom:8px;right:8px;pointer-events:none;white-space:pre-wrap";
root.appendChild(overlay);

const scene = new Scene();
const camera = new PerspectiveCamera(40, 1, 0.1, 100000);
camera.up.set(0, 0, 1); // OpenSCAD is Z-up
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new AmbientLight(0xffffff, 0.9));
const key = new DirectionalLight(0xffffff, 2.2);
const fill = new DirectionalLight(0xffffff, 0.8);
scene.add(key, fill);
const material = new MeshStandardMaterial({ color: 0xf9d72c, metalness: 0.1, roughness: 0.6, flatShading: true });
let mesh: Object3D | null = null;
let grid: GridHelper | null = null;
let dark = false;

function applyTheme(next: "light" | "dark") {
  dark = next === "dark";
  scene.background = new Color(dark ? 0x1b1d23 : 0xf2f3f5);
  overlay.style.color = dark ? "#c9ccd3" : "#444";
}
applyTheme("light");

const markup = createMarkup(root, () => {
  renderer.render(scene, camera);
  return renderer.domElement;
}, () => {
  markup.stop();
  controls.enabled = true;
  renderer.domElement.style.visibility = "visible";
  post({ type: "drawingEnded" });
}, choose => post({ type: "share", choose }));

function resize() {
  markup.resize();
  const { clientWidth: w, clientHeight: h } = root;
  renderer.setSize(w, h, false);
  renderer.domElement.style.cssText = "width:100%;height:100%;display:block";
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(root);
resize();

function solid(geometry: BufferGeometry): Object3D {
  geometry.computeVertexNormals();
  return new Mesh(geometry, material);
}

function frame(model: Object3D, keepView: boolean) {
  if (mesh) {
    scene.remove(mesh);
    mesh.traverse((object) => (object as Mesh).geometry?.dispose());
  }
  if (grid) {
    scene.remove(grid);
    grid.geometry.dispose();
  }
  mesh = model;
  scene.add(mesh);
  const box = new Box3().setFromObject(mesh);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const radius = Math.max(size.length() / 2, 1);
  grid = new GridHelper(Math.ceil((radius * 4) / 10) * 10, 20, dark ? 0x555a66 : 0xaaaaaa, dark ? 0x353944 : 0xd0d0d0);
  grid.rotation.x = Math.PI / 2; // lie in the XY plane
  grid.position.set(center.x, center.y, box.min.z);
  scene.add(grid);
  if (!keepView) {
    const distance = radius / Math.sin((camera.fov * Math.PI) / 360);
    camera.position.copy(center).add(new Vector3(1, -1.2, 0.9).normalize().multiplyScalar(distance));
    controls.target.copy(center);
  }
  camera.near = radius / 100;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  key.position.copy(center).add(new Vector3(1, -1, 2).multiplyScalar(radius));
  fill.position.copy(center).add(new Vector3(-1, 1, -0.5).multiplyScalar(radius));
  controls.update();
}

function loop() {
  requestAnimationFrame(loop);
  if (!controls.enabled) return;
  controls.update();
  renderer.render(scene, camera);
}
loop();

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function writeFile(fs: { mkdir(p: string): void; writeFile(p: string, d: string | Uint8Array): void }, file: { path: string; content: string; encoding: "utf8" | "base64" }) {
  const parts = `/${file.path}`.split("/").filter(Boolean);
  let dir = "";
  for (const part of parts.slice(0, -1)) {
    dir += `/${part}`;
    try {
      fs.mkdir(dir);
    } catch {
      /* already exists */
    }
  }
  fs.writeFile(`/${parts.join("/")}`, file.encoding === "base64" ? decodeBase64(file.content) : file.content);
}

let generation = 0;
let firstModel = true;

async function render(mode: "preview" | "render", params: Record<string, string>, entry: string, files: { path: string; content: string; encoding: "utf8" | "base64" }[]) {
  const mine = ++generation;
  post({ type: "rendering" });
  overlay.textContent = "";
  const started = performance.now();
  const lines: string[] = [];
  const fail = (message: string) => {
    if (mine !== generation) return;
    overlay.style.color = "#e5484d";
    overlay.textContent = [message, ...lines.filter((line) => !/^\s*(Could not initialize localization)/.test(line))].slice(0, 25).join("\n");
    post({ type: "failed", message, log: lines.join("\n") });
  };
  try {
    // An OpenSCAD instance can only run once, so every render gets a fresh one.
    const instance = await OpenSCAD({
      noInitialRun: true,
      wasmBinary,
      print: (text: string) => lines.push(text),
      printErr: (text: string) => lines.push(text),
    });
    for (const file of files) writeFile(instance.FS, file);
    let code = 1;
    let crashed = false;
    try {
      const defines = Object.entries(params).flatMap(([name, value]) => ["-D", `${name}=${value}`]);
      code = instance.callMain(
        mode === "preview"
          ? [`/${entry}`, ...defines, "--export-format=csg", "-o", "/out.csg"]
          : [`/${entry}`, ...defines, "--backend=manifold", "--export-format=binstl", "-o", "/out.stl"],
      );
    } catch {
      crashed = true;
    }
    if (mine !== generation) return;
    if (mode === "preview" && !crashed && code === 0) {
      try {
        const csg = instance.FS.readFile("/out.csg", { encoding: "utf8" });
        if (mine === generation) showCsg(csg, Math.round(performance.now() - started), lines.join("\n"));
        return;
      } catch {
        /* fall through to the error handling below */
      }
    }
    let stl: Uint8Array | null = null;
    try {
      stl = instance.FS.readFile("/out.stl");
    } catch {
      stl = null;
    }
    if (crashed && !stl) {
      return fail("OpenSCAD crashed. The built-in WebAssembly engine can run out of memory on large models. Install OpenSCAD on the daemon machine to render them natively.");
    }
    if (code !== 0 || !stl) {
      const errors = lines.filter((line) => /error|warning/i.test(line)).join("\n");
      return fail(errors ? "OpenSCAD could not render this file" : "OpenSCAD produced no geometry");
    }
    const geometry = new STLLoader().parse(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength) as ArrayBuffer);
    const triangles = (geometry.getAttribute("position")?.count ?? 0) / 3;
    if (triangles === 0) return fail("The model is empty (OpenSCAD produced no geometry)");
    frame(solid(geometry), !firstModel);
    firstModel = false;
    const warnings = lines.filter((line) => /^\s*(WARNING|ECHO)/i.test(line));
    overlay.style.color = dark ? "#c9ccd3" : "#444";
    overlay.textContent = warnings.join("\n").slice(0, 2000);
    post({ type: "rendered", triangles, ms: Math.round(performance.now() - started), log: lines.join("\n") });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

/** Preview: draw an OpenSCAD CSG tree directly, without computing the merged mesh. */
function showCsg(text: string, ms: number, log: string) {
  try {
    const started = performance.now();
    const { parts, unsupported } = buildPreview(parseCsg(text));
    if (parts.length === 0) {
      post({ type: "failed", message: "The model is empty (OpenSCAD produced no geometry)", log });
      return;
    }
    const byColor = new Map<string, { color: [number, number, number, number] | null; geometries: BufferGeometry[] }>();
    for (const part of parts) {
      const id = part.color ? part.color.join(",") : "default";
      const entry = byColor.get(id) ?? { color: part.color, geometries: [] };
      entry.geometries.push(part.geometry);
      byColor.set(id, entry);
    }
    const group = new Group();
    let triangles = 0;
    for (const { color, geometries } of byColor.values()) {
      const geometry = mergeGeometries(geometries, false);
      if (!geometry) continue;
      triangles += geometry.getAttribute("position").count / 3;
      const mat = new MeshStandardMaterial({ color: color ? new Color(color[0], color[1], color[2]) : 0xf9d72c, metalness: 0.1, roughness: 0.6, flatShading: true, side: DoubleSide, transparent: !!color && color[3] < 1, opacity: color ? color[3] : 1 });
      group.add(new Mesh(geometry, mat));
    }
    generation++;
    frame(group, !firstModel);
    firstModel = false;
    const skipped = Object.entries(unsupported).map(([name, count]) => `${name} ×${count}`);
    overlay.style.color = dark ? "#c9ccd3" : "#444";
    overlay.textContent = skipped.length ? `Preview does not draw: ${skipped.join(", ")}` : "";
    post({ type: "rendered", triangles, ms: ms + Math.round(performance.now() - started), log });
  } catch (error) {
    post({ type: "failed", message: error instanceof Error ? error.message : String(error), log });
  }
}

function showModel(stl: ArrayBuffer, ms: number, log: string) {
  try {
    const geometry = new STLLoader().parse(stl);
    const triangles = (geometry.getAttribute("position")?.count ?? 0) / 3;
    if (triangles === 0) {
      post({ type: "failed", message: "The model is empty (OpenSCAD produced no geometry)", log });
      return;
    }
    generation++;
    frame(solid(geometry), !firstModel);
    firstModel = false;
    const warnings = log.split("\n").filter((line) => /^\s*(WARNING|ECHO)/i.test(line));
    overlay.style.color = dark ? "#c9ccd3" : "#444";
    overlay.textContent = warnings.join("\n").slice(0, 2000);
    post({ type: "rendered", triangles, ms, log });
  } catch (error) {
    post({ type: "failed", message: error instanceof Error ? error.message : String(error), log });
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const parsed = toRuntimeSchema.safeParse(event.data);
  if (!parsed.success) return;
  const message = parsed.data;
  if (message.type === "shareState") {
    markup.shareState(message.busy, message.multiple);
    return;
  }
  if (message.type === "markup") {
    if (message.action === "capture") {
      try {
        const png = markup.exportPng();
        post({ type: "screenshot", png: png === "data:," ? null : png });
      } catch {
        post({ type: "screenshot", png: null });
      }
    } else {
      markup.start(dark);
      controls.enabled = false;
      renderer.domElement.style.visibility = "hidden";
    }
    return;
  }
  if (message.type === "theme") applyTheme(message.theme);
  else if (message.type === "csg") {
    applyTheme(message.theme);
    showCsg(message.text, message.ms, message.log);
  } else if (message.type === "model") {
    applyTheme(message.theme);
    showModel(message.stl, message.ms, message.log);
  } else {
    applyTheme(message.theme);
    void render(message.mode, message.params ?? {}, message.entry, message.files);
  }
});
post({ type: "ready" });
