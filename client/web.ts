import { Linking, Platform } from "react-native";
import { fromRuntimeSchema, type FromRuntime, type ToRuntime } from "../shared/runtime-protocol";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface FrameElement {
  style: Record<string, string>;
  srcdoc: string;
  title: string;
  setAttribute(name: string, value: string): void;
  remove(): void;
  contentWindow: { postMessage(message: unknown, targetOrigin: string): void } | null;
}
interface MessageEventLike {
  source: unknown;
  data: unknown;
}
declare const window: {
  open(url: string, target: string, features: string): unknown;
  addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
};
declare const document: { createElement(tag: "iframe"): FrameElement };
declare function atob(data: string): string;
declare class Blob {
  constructor(parts: unknown[]);
  stream(): { pipeThrough(transform: unknown): unknown };
}
declare class DecompressionStream {
  constructor(format: "gzip");
}
declare class TextDecoder {
  decode(input: ArrayBuffer): string;
}
declare class Response {
  constructor(body: unknown);
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export const isWeb = Platform.OS === "web";

export async function openExternal(url: string): Promise<void> {
  if (Platform.OS === "web") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Linking.openURL(url);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// The runtime is ~12 MB; fetch it once per page load per content hash.
let runtimeCache: { hash: string; html: Promise<string> } | null = null;

export interface RuntimeSource {
  info(): Promise<{ hash: string; chunks: number }>;
  chunk(hash: string, index: number): Promise<string>;
}

/** The viewer iframe document, gunzipped. Cached by content hash; never touched on native. */
export async function loadRuntimeHtml(source: RuntimeSource): Promise<string> {
  if (Platform.OS !== "web") throw new Error("The SCAD viewer runs in the web and desktop apps only");
  const { hash, chunks } = await source.info();
  if (runtimeCache?.hash === hash) return runtimeCache.html;
  const html = (async () => {
    const parts = await Promise.all(
      Array.from({ length: chunks }, async (_, index) => base64ToBytes(await source.chunk(hash, index))),
    );
    const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  })();
  runtimeCache = { hash, html };
  html.catch(() => {
    if (runtimeCache?.html === html) runtimeCache = null;
  });
  return html;
}

export interface ScadFrame {
  send(message: ToRuntime): void;
  capture(): Promise<string>;
  destroy(): void;
}

/**
 * Mount the viewer runtime in a sandboxed iframe inside `host` (the DOM node behind a React
 * Native Web View). The iframe has an opaque origin, its own scripts and CSS, so nothing
 * leaks into or out of the app. Only messages from that iframe's window, matching the protocol
 * schema, reach `onMessage`.
 */
export function mountScadFrame(
  host: unknown,
  html: string,
  onMessage: (message: FromRuntime) => void,
): ScadFrame {
  if (Platform.OS !== "web") throw new Error("The SCAD viewer runs in the web and desktop apps only");
  const frame = document.createElement("iframe");
  frame.title = "SCAD viewer";
  frame.setAttribute("sandbox", "allow-scripts");
  Object.assign(frame.style, { width: "100%", height: "100%", border: "0", display: "block", background: "transparent" });
  frame.srcdoc = html;
  let pending: ((png: string | null) => void) | undefined;
  const listener = (event: MessageEventLike) => {
    if (event.source !== frame.contentWindow) return;
    const parsed = fromRuntimeSchema.safeParse(event.data);
    if (!parsed.success) return;
    if (parsed.data.type === "screenshot") pending?.(parsed.data.png);
    else onMessage(parsed.data);
  };
  window.addEventListener("message", listener);
  (host as { appendChild(child: FrameElement): void }).appendChild(frame);
  return {
    send(message) {
      // The frame's origin is opaque, so "*" is the only target; the payload is the user's own model.
      frame.contentWindow?.postMessage(message, "*");
    },
    capture() {
      return new Promise<string>((resolve, reject) => {
        if (pending) return reject(new Error("Capture already in progress"));
        const timer = setTimeout(() => pending?.(null), 10000);
        pending = png => {
          clearTimeout(timer);
          pending = undefined;
          if (png) resolve(png);
          else reject(new Error("Could not capture the view"));
        };
        this.send({ type: "markup", action: "capture" });
      });
    },
    destroy() {
      pending?.(null);
      window.removeEventListener("message", listener);
      frame.remove();
    },
  };
}

/** Joins base64 gzip chunks and gunzips them into one buffer. */
export async function gunzipChunks(chunks: string[]): Promise<ArrayBuffer> {
  const parts = chunks.map(base64ToBytes);
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export function decodeUtf8(buffer: ArrayBuffer): string {
  return new TextDecoder().decode(buffer);
}
