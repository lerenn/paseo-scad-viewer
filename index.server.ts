import type { PluginServerContext } from "@getpaseo/plugin/server";
import { bundleFile, engineInfo, getRuntimeChunk, getRuntimeInfo, listFiles, nativeChunkFile, nativeRenderFile, statFile } from "./server/handlers";
import {
  bundleFileRpc,
  engineInfoRpc,
  listFilesRpc,
  nativeChunkRpc,
  nativeRenderRpc,
  runtimeChunkRpc,
  runtimeInfoRpc,
  statFileRpc,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  server.handle(listFilesRpc, listFiles);
  server.handle(statFileRpc, statFile);
  server.handle(bundleFileRpc, bundleFile);
  server.handle(runtimeInfoRpc, getRuntimeInfo);
  server.handle(runtimeChunkRpc, getRuntimeChunk);
  server.handle(engineInfoRpc, engineInfo);
  server.handle(nativeRenderRpc, nativeRenderFile);
  server.handle(nativeChunkRpc, nativeChunkFile);
  return () => {};
}
