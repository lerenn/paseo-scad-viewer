import { type PluginComposer, useAgent, useAgents, useComposers, useRpc, useWorkspace } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { saveScreenshotRpc } from "../shared/rpc";
import { base64ToBytes, type ScadFrame } from "./web";

function Conversation({ id, theme, select }: { id: string; theme: PluginTheme; select(composer: PluginComposer): void }) {
  const [composer] = useComposers({ agentId: id });
  const title = useAgent(id, agent => agent.title);
  if (!composer) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => select(composer)} style={{ padding: 8 }}>
      <Text style={{ color: theme.colors.foreground }}>{title || id}</Text>
    </Pressable>
  );
}

interface Props {
  children: React.ReactNode;
  workspaceId: string;
  theme: PluginTheme;
  frame: React.RefObject<ScadFrame | null>;
  ready: boolean;
  drawing: boolean;
  shareRef: React.RefObject<((choose: boolean) => void) | null>;
  onDraw(): void;
}

export function Markup({ workspaceId, theme, frame, ready, drawing, shareRef, onDraw, children }: Props) {
  const [selected, setSelected] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const host = useWorkspace(workspaceId, workspace => workspace.hostId);
  const agents = useAgents({
    hosts: host ? [host] : [],
    where: agent => agent.workspaceId === workspaceId && !agent.background && !agent.parentAgentId,
    orderBy: ["lastActivityAt", "desc"],
  });
  const target = agents.find(agent => agent.id === selected) ?? (agents.length === 1 ? agents[0] : undefined);
  const [focused] = useComposers({ focused: true });
  const [composer] = useComposers(target ? { agentId: target.id } : { focused: true });
  const targetTitle = useAgent(target?.id ?? "", agent => agent.title);
  const save = useRpc(saveScreenshotRpc);

  async function share(destination = focused ?? composer) {
    if (!destination) {
      setChoosing(true);
      return;
    }
    if (!frame.current || busy) return;
    setBusy(true);
    setChoosing(false);
    setNotice("");
    let savedPath: string | undefined;
    try {
      const png = await frame.current.capture();
      const { path } = await save(base64ToBytes(png.slice("data:image/png;base64,".length)));
      savedPath = path;
      destination.insertText(` ${path} `);
      setNotice("Path inserted");
      await destination.focus().catch(() => setNotice("Path inserted · open the conversation to view"));
    } catch (error) {
      setNotice(savedPath ? "Screenshot saved at " + savedPath : error instanceof Error ? error.message : "Could not share screenshot");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!drawing) return;
    shareRef.current = choose => {
      if (busy) return;
      if (choose) setChoosing(open => !open);
      else void share();
    };
    return () => { shareRef.current = null; };
  });

  const multiple = agents.length > 1;
  useEffect(() => {
    if (drawing) frame.current?.send({ type: "shareState", busy, multiple });
  }, [drawing, frame, busy, multiple]);

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 6, gap: 4, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {children}
        {ready && !drawing && (
          <Pressable accessibilityRole="button" accessibilityLabel="Draw"
            onPress={() => {
              frame.current?.send({ type: "markup", action: "start" });
              onDraw();
              setChoosing(false);
              setNotice("");
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.colors.surface2 }}>
            <Icon name="Pen" size={15} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground }}>Draw</Text>
          </Pressable>
        )}
      </View>
      {drawing && selected && !focused && target && <Text numberOfLines={1} style={{ textAlign: "right", color: theme.colors.foregroundMuted }}>{targetTitle || target.id}</Text>}
      {drawing && choosing && <ScrollView style={{ maxHeight: 140 }}>
        {!agents.length && <Text style={{ color: theme.colors.foregroundMuted }}>Open a conversation in this workspace first.</Text>}
        {agents.map(agent => <Conversation key={agent.key} id={agent.id} theme={theme} select={destination => {
          setSelected(agent.id);
          void share(destination);
        }} />)}
      </ScrollView>}
      {!!notice && <Text selectable style={{ color: theme.colors.foregroundMuted }}>{notice}</Text>}
    </View>
  );
}
