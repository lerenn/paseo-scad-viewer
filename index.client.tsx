import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ScadFilePanel, ScadPanel } from "./client/panel";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "models",
    title: "SCAD",
    icon: "Box",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: ScadPanel,
  });
  client.addFilePanel({
    id: "scad",
    title: "SCAD viewer",
    icon: "Box",
    files: { extensions: ["scad"] },
    Component: ScadFilePanel,
  });
  client.addCommandCenterItem({
    id: "open-models",
    title: "Open SCAD models",
    icon: "Box",
    keywords: ["scad", "openscad", "3d", "model", "cad"],
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("models");
    },
  });
  return () => {};
}
