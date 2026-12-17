import { saveScreenshot } from "./server/screenshot";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { bundleFile, engineInfo, getRuntimeChunk, getRuntimeInfo, listFiles, listParams, nativeChunkFile, nativeRenderFile, statFile } from "./server/handlers";
import {
  bundleFileRpc,
  engineInfoRpc,
  listFilesRpc,
  saveScreenshotRpc,
  paramsRpc,
  nativeChunkRpc,
  nativeRenderRpc,
  runtimeChunkRpc,
  runtimeInfoRpc,
  statFileRpc,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  server.handle(saveScreenshotRpc, saveScreenshot);
  server.handle(listFilesRpc, listFiles);
  server.handle(statFileRpc, statFile);
  server.handle(bundleFileRpc, bundleFile);
  server.handle(runtimeInfoRpc, getRuntimeInfo);
  server.handle(runtimeChunkRpc, getRuntimeChunk);
  server.handle(engineInfoRpc, engineInfo);
  server.handle(paramsRpc, listParams);
  server.handle(nativeRenderRpc, nativeRenderFile);
  server.handle(nativeChunkRpc, nativeChunkFile);
  return () => {};
}
