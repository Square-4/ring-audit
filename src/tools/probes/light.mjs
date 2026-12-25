import * as l from "@lightprotocol/stateless.js";
import { PublicKey } from "@solana/web3.js";
import { PAYER, RPC, probe, web3v1 } from "./base.mjs";

await probe(async () => {
  const payer = new PublicKey(PAYER);
  const rpc = l.createRpc(RPC, RPC, RPC);
  const outputStateTreeInfo = l.selectStateTreeInfo(await rpc.getStateTreeInfos());
  return web3v1([await l.LightSystemProgram.compress({ payer, toAddress: payer, lamports: 1_000_000, outputStateTreeInfo })]);
});
