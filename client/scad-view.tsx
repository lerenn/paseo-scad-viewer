import { useRpc } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { bundleFileRpc, engineInfoRpc, nativeChunkRpc, nativeRenderRpc, runtimeChunkRpc, runtimeInfoRpc, statFileRpc } from "../shared/rpc";
import { gunzipChunks, loadRuntimeHtml, mountScadFrame, type ScadFrame } from "./web";

const POLL_MS = 1000;

type Status =
  | { kind: "loading" }
  | { kind: "rendering"; startedAt: number; note: string }
  | { kind: "ready"; triangles: number; ms: number; engine: string }
  | { kind: "missing" }
  | { kind: "error"; message: string; log?: string };

function isDark(color: string): boolean {
  const hex = /^#([0-9a-f]{6})/i.exec(color)?.[1];
  if (!hex) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (0.299 * r! + 0.587 * g! + 0.114 * b!) / 255 < 0.5;
}

interface Props {
  workspaceId: string;
  /** Workspace-relative, or absolute inside the workspace. */
  path: string;
  theme: PluginTheme;
}

type RenderMode = "preview" | "render";

function IndeterminateBar({ color, track }: { color: string; track: string }) {
  const position = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(position, { toValue: 1, duration: 1400, useNativeDriver: false }));
    loop.start();
    return () => loop.stop();
  }, [position]);
  return (
    <View style={{ height: 3, backgroundColor: track, overflow: "hidden" }}>
      <Animated.View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          width: "30%",
          backgroundColor: color,
          left: position.interpolate({ inputRange: [0, 1], outputRange: ["-30%", "100%"] }),
        }}
      />
    </View>
  );
}

/**
 * One open model. The file (and everything it includes) on the daemon is the source of truth: a
 * cheap stat RPC about once a second notices edits by you or an agent, and a change re-sends the
 * bundle to the iframe, which compiles it with OpenSCAD WebAssembly and shows the result.
 */
export function ScadView({ workspaceId, path, theme }: Props) {
  const hostRef = useRef<unknown>(null);
  const frameRef = useRef<ScadFrame | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [mode, setMode] = useState<RenderMode>("preview");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [, setTick] = useState(0);
  const dark = isDark(theme.colors.surface0);
  const darkRef = useRef(dark);
  darkRef.current = dark;

  const rpc = {
    bundle: useRpc(bundleFileRpc),
    stat: useRpc(statFileRpc),
    engine: useRpc(engineInfoRpc),
    native: useRpc(nativeRenderRpc),
    nativeChunk: useRpc(nativeChunkRpc),
    info: useRpc(runtimeInfoRpc),
    chunk: useRpc(runtimeChunkRpc),
  };
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const versionResetRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const state = { version: "", ready: false, busy: false, native: null as string | null, engine: "WebAssembly" };
    versionResetRef.current = () => {
      state.version = "";
    };
    setStatus({ kind: "loading" });

    /** Render with the OpenSCAD installed on the daemon machine. False means: use WebAssembly instead. */
    async function renderNative(): Promise<boolean> {
      setStatus({ kind: "rendering", startedAt: Date.now(), note: "Starting OpenSCAD" });
      for (;;) {
        const mode = modeRef.current;
        const job = await rpcRef.current.native({ workspaceId, path, mode });
        if (disposed) return true;
        if (mode !== modeRef.current) {
          state.version = ""; // the user switched mode: render again
          return true;
        }
        if (job.state === "running") {
          setStatus({ kind: "rendering", startedAt: Date.now() - job.elapsedMs, note: job.note });
          await new Promise((resolve) => setTimeout(resolve, 700));
          if (disposed) return true;
          continue;
        }
        if (job.state === "failed") {
          if (job.message.includes("not installed")) {
            state.native = null;
            return false;
          }
          const tail = job.log.split("\n").filter((line) => /error|warning|parse/i.test(line)).slice(0, 8).join("\n");
          setStatus({ kind: "error", message: tail ? `${job.message}\n${tail}` : job.message });
          return true;
        }
        const parts: string[] = [];
        for (let index = 0; index < job.chunks; index++) {
          parts.push((await rpcRef.current.nativeChunk({ hash: job.hash, index })).base64);
        }
        const stl = await gunzipChunks(parts);
        if (disposed) return true;
        state.engine = state.native ? `OpenSCAD ${state.native}` : "OpenSCAD";
        setWarnings([]);
        frameRef.current?.send({ type: "model", stl, ms: job.ms, log: job.log, theme: darkRef.current ? "dark" : "light" });
        return true;
      }
    }

    async function refresh() {
      if (state.busy || !state.ready || disposed) return;
      state.busy = true;
      try {
        const stat = await rpcRef.current.stat({ workspaceId, path });
        if (disposed) return;
        if (!stat.exists) {
          setStatus({ kind: "missing" });
          state.version = "";
          return;
        }
        if (stat.version === state.version) return;
        state.version = stat.version ?? "";
        if (state.native && (await renderNative())) return;
        const bundle = await rpcRef.current.bundle({ workspaceId, path });
        if (disposed) return;
        state.version = bundle.version;
        state.engine = "WebAssembly";
        setWarnings(bundle.warnings);
        frameRef.current?.send({ type: "render", mode: modeRef.current, entry: bundle.entry, files: bundle.files, theme: darkRef.current ? "dark" : "light" });
      } catch (error) {
        if (!disposed) setStatus({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      } finally {
        state.busy = false;
      }
    }

    (async () => {
      try {
        const html = await loadRuntimeHtml({
          info: () => rpcRef.current.info({}),
          chunk: async (hash, index) => (await rpcRef.current.chunk({ hash, index })).base64,
        });
        if (disposed || !hostRef.current) return;
        frameRef.current = mountScadFrame(hostRef.current, html, (message) => {
          switch (message.type) {
            case "ready":
              state.ready = true;
              void rpcRef.current.engine({}).then(
                (info) => {
                  state.native = info.native;
                  void refresh();
                },
                () => void refresh(),
              );
              break;
            case "rendering":
              setStatus({ kind: "rendering", startedAt: Date.now(), note: "Compiling with the built-in WebAssembly engine" });
              break;
            case "rendered":
              setStatus({ kind: "ready", triangles: message.triangles, ms: message.ms, engine: state.engine });
              break;
            case "failed":
              setStatus({ kind: "error", message: message.message, log: message.log });
              break;
          }
        });
        timer = setInterval(() => void refresh(), POLL_MS);
      } catch (error) {
        if (!disposed) setStatus({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      }
    })();

    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      frameRef.current?.destroy();
      frameRef.current = null;
    };
  }, [workspaceId, path]);

  // Switching mode renders again: the poll sees an empty version and starts a new render.
  const switchMode = (next: RenderMode) => {
    if (next !== modeRef.current) setMode(next);
  };
  useEffect(() => {
    versionResetRef.current();
  }, [mode]);
  const rendering = status.kind === "rendering";
  useEffect(() => {
    if (!rendering) return;
    const id = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [rendering]);

  useEffect(() => {
    frameRef.current?.send({ type: "theme", theme: dark ? "dark" : "light" });
  }, [dark]);

  const pill = (value: RenderMode, label: string, hint: string) => {
    const active = mode === value;
    return (
      <Pressable
        key={value}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${label}: ${hint}`}
        onPress={() => switchMode(value)}
        style={{
          paddingHorizontal: 12,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: active ? theme.colors.accent : "transparent",
        }}
      >
        <Text style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontWeight: active ? "600" : "400" }}>{label}</Text>
      </Pressable>
    );
  };
  const muted = { color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingVertical: 4 };
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <View style={{ flexDirection: "row", padding: 2, borderRadius: 8, backgroundColor: theme.colors.surface2 }}>
          {pill("preview", "F5 Preview", "top-level objects are not merged, faster on some models")}
          {pill("render", "F6 Render", "slower, one merged solid")}
        </View>
        <Text style={{ color: theme.colors.foregroundMuted, flexShrink: 1 }} numberOfLines={1}>
          {mode === "preview" ? "Top-level objects are shown unmerged" : "Full render: one merged solid"}
        </Text>
      </View>
      {status.kind === "rendering" ? <IndeterminateBar color={theme.colors.accent} track={theme.colors.surface2} /> : null}
      {status.kind === "missing" ? <Text style={{ ...muted, color: theme.colors.statusDanger }}>{path} no longer exists.</Text> : null}
      {status.kind === "error" ? (
        <Text style={{ ...muted, color: theme.colors.statusDanger }} numberOfLines={4}>
          {status.message}
        </Text>
      ) : null}
      {status.kind === "loading" ? <Text style={muted}>Loading viewer…</Text> : null}
      {status.kind === "rendering" ? (
        <Text style={muted} numberOfLines={1}>
          {mode === "preview" ? "Previewing" : "Rendering"} · {Math.max(0, Math.round((Date.now() - status.startedAt) / 1000))} s · {status.note}
        </Text>
      ) : null}
      {status.kind === "ready" ? (
        <Text style={muted}>
          {status.triangles.toLocaleString()} triangles · rendered in {(status.ms / 1000).toFixed(1)} s · {status.engine}
        </Text>
      ) : null}
      {warnings.length > 0 ? (
        <Text style={{ ...muted, color: theme.colors.statusWarning ?? theme.colors.foregroundMuted }} numberOfLines={3}>
          {warnings.join("\n")}
        </Text>
      ) : null}
      <View ref={hostRef as never} style={{ flex: 1, minHeight: 0 }} />
    </View>
  );
}
