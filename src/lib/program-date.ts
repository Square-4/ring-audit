export type RpcCall = (method: string, params: unknown[]) => Promise<any>;

export function rpcAt(url: string): RpcCall {
  return async (method, params) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    return ((await res.json()) as { result?: any }).result;
  };
}

/** When a program on devnet was last replaced, which is what "the network changed" means here. */
export async function programUpdate(call: RpcCall, program: string): Promise<{ programSlot?: number; programUpdatedAt?: string }> {
  try {
    const account = await call("getAccountInfo", [program, { encoding: "jsonParsed" }]);
    const dataAddress = account?.value?.data?.parsed?.info?.programData;
    if (!dataAddress) return {};
    const data = await call("getAccountInfo", [dataAddress, { encoding: "base64", dataSlice: { offset: 4, length: 8 } }]);
    const programSlot = Number(Buffer.from(data.value.data[0], "base64").readBigUInt64LE());
    const time = await call("getBlockTime", [programSlot]);
    return { programSlot, ...(time ? { programUpdatedAt: new Date(time * 1000).toISOString() } : {}) };
  } catch {
    return {};
  }
}
