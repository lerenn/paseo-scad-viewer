import { useRpc, type PluginFilePanelProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { listFilesRpc } from "../shared/rpc";
import { ScadView } from "./scad-view";
import { isWeb } from "./web";

type Common = Pick<PluginWorkspacePanelProps, "theme" | "layout" | "workspaceId">;

function NativeNotice({ theme, layout }: Common) {
  return (
    <View style={{ flex: 1, padding: layout.compact ? 16 : 24, gap: 8, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 18 }}>The SCAD viewer is desktop and web only</Text>
      <Text style={{ color: theme.colors.foregroundMuted }}>Open this workspace in the Paseo desktop app or in a browser to view OpenSCAD models.</Text>
    </View>
  );
}

/** The + menu panel: lists the .scad files of the workspace and opens one in the viewer. */
export function ScadPanel(props: PluginWorkspacePanelProps) {
  if (!isWeb) return <NativeNotice {...props} />;
  return <WebPanel {...props} />;
}

function WebPanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const listFiles = useRpc(listFilesRpc);
  const [selected, setSelected] = useState<string | null>(null);
  const styles = useMemo(
    () => ({
      root: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
      bar: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, paddingHorizontal: layout.compact ? 12 : 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
      title: { color: theme.colors.foreground },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      row: { paddingHorizontal: layout.compact ? 12 : 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
    }),
    [theme, layout.compact],
  );
  const files = useQuery({ queryKey: ["scad-viewer", "files", workspaceId], queryFn: () => listFiles({ workspaceId }), refetchInterval: 5000 });

  if (selected) {
    return (
      <View style={styles.root}>
        <View style={styles.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to model list" onPress={() => setSelected(null)}>
            <Text style={styles.title}>‹ Models</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>{selected}</Text>
        </View>
        <ScadView key={`${workspaceId}:${selected}`} workspaceId={workspaceId} path={selected} theme={theme} />
      </View>
    );
  }
  return (
    <View style={styles.root}>
      <ScrollView style={{ flex: 1 }}>
        {files.error ? <Text style={{ color: theme.colors.statusDanger, padding: 12 }}>{files.error instanceof Error ? files.error.message : String(files.error)}</Text> : null}
        {files.data?.files.map((file) => (
          <Pressable key={file.path} accessibilityRole="button" onPress={() => setSelected(file.path)} style={styles.row}>
            <Text style={styles.title}>{file.path}</Text>
            <Text style={styles.muted}>{new Date(file.mtimeMs).toLocaleString()}</Text>
          </Pressable>
        ))}
        {files.data && files.data.files.length === 0 ? <Text style={[styles.muted, { padding: 16 }]}>No .scad files in this workspace yet. Ask an agent to write one.</Text> : null}
        {files.data?.truncated ? <Text style={[styles.muted, { padding: 16 }]}>Showing the first 500 models.</Text> : null}
        {files.isLoading ? <Text style={[styles.muted, { padding: 16 }]}>Loading…</Text> : null}
      </ScrollView>
    </View>
  );
}

/** The file panel: opening a .scad file from the file explorer shows it in the viewer. */
export function ScadFilePanel({ theme, layout, workspaceId, file }: PluginFilePanelProps) {
  if (!isWeb) return <NativeNotice theme={theme} layout={layout} workspaceId={workspaceId} />;
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <ScadView key={file.path} workspaceId={workspaceId} path={file.path} theme={theme} />
    </View>
  );
}
