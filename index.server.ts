import type { PluginServerContext } from "@getpaseo/plugin/server";
import { bundleFile, getRuntimeChunk, getRuntimeInfo, listFiles, statFile } from "./server/handlers";
import { bundleFileRpc, listFilesRpc, runtimeChunkRpc, runtimeInfoRpc, statFileRpc } from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  server.handle(listFilesRpc, listFiles);
  server.handle(statFileRpc, statFile);
  server.handle(bundleFileRpc, bundleFile);
  server.handle(runtimeInfoRpc, getRuntimeInfo);
  server.handle(runtimeChunkRpc, getRuntimeChunk);
  return () => {};
}
