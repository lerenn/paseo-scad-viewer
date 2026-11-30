import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { bundleFileRpc, listFilesRpc, runtimeChunkRpc, statFileRpc } from "../shared/rpc";
import { runtimeChunk, runtimeInfo } from "./assets";
import { bundleScad, listScad } from "./files";
import { PathError } from "./paths";
import { workspaceDirectory } from "./workspace";

export async function listFiles({ workspaceId }: RpcInput<typeof listFilesRpc>, { paseo }: PluginHandlerContext) {
  return listScad(await workspaceDirectory(paseo, workspaceId));
}

export async function statFile(input: RpcInput<typeof statFileRpc>, { paseo }: PluginHandlerContext) {
  try {
    const bundle = await bundleScad(await workspaceDirectory(paseo, input.workspaceId), input.path);
    return { exists: true, version: bundle.version };
  } catch (error) {
    if (error instanceof PathError && error.message.startsWith("No such file")) return { exists: false, version: null };
    throw error;
  }
}

export async function bundleFile(input: RpcInput<typeof bundleFileRpc>, { paseo }: PluginHandlerContext) {
  return bundleScad(await workspaceDirectory(paseo, input.workspaceId), input.path);
}

export function getRuntimeInfo() {
  return runtimeInfo();
}

export function getRuntimeChunk({ hash, index }: RpcInput<typeof runtimeChunkRpc>) {
  return runtimeChunk(hash, index);
}
