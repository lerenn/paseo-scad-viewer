import OpenSCAD from "../vendor/openscad/openscad.js";
import wasmBinary from "../vendor/openscad/openscad.wasm";
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  GridHelper,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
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
let mesh: Mesh | null = null;
let grid: GridHelper | null = null;
let dark = false;

function applyTheme(next: "light" | "dark") {
  dark = next === "dark";
  scene.background = new Color(dark ? 0x1b1d23 : 0xf2f3f5);
  overlay.style.color = dark ? "#c9ccd3" : "#444";
}
applyTheme("light");

function resize() {
  const { clientWidth: w, clientHeight: h } = root;
  renderer.setSize(w, h, false);
  renderer.domElement.style.cssText = "width:100%;height:100%;display:block";
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(root);
resize();

function frame(geometry: BufferGeometry, keepView: boolean) {
  if (mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  if (grid) {
    scene.remove(grid);
    grid.geometry.dispose();
  }
  geometry.computeVertexNormals();
  mesh = new Mesh(geometry, material);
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

async function render(mode: "preview" | "render", entry: string, files: { path: string; content: string; encoding: "utf8" | "base64" }[]) {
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
      code = instance.callMain([`/${entry}`, "--backend=manifold", ...(mode === "preview" ? ["--enable=lazy-union"] : []), "--export-format=binstl", "-o", "/out.stl"]);
    } catch {
      crashed = true;
    }
    if (mine !== generation) return;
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
    frame(geometry, !firstModel);
    firstModel = false;
    const warnings = lines.filter((line) => /^\s*(WARNING|ECHO)/i.test(line));
    overlay.style.color = dark ? "#c9ccd3" : "#444";
    overlay.textContent = warnings.join("\n").slice(0, 2000);
    post({ type: "rendered", triangles, ms: Math.round(performance.now() - started), log: lines.join("\n") });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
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
    frame(geometry, !firstModel);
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
  if (message.type === "theme") applyTheme(message.theme);
  else if (message.type === "model") {
    applyTheme(message.theme);
    showModel(message.stl, message.ms, message.log);
  } else {
    applyTheme(message.theme);
    void render(message.mode, message.entry, message.files);
  }
});
post({ type: "ready" });
