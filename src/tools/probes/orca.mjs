import * as o from "@orca-so/whirlpools";
import * as k from "@solana/kit";
import { PAYER, RPC, kit, probe } from "./base.mjs";

const POOL = "3KBZiL2g8C7tiJ32hTv5v3KM7aK9htpqTw4cTXz1HvPt"; // Orca's own SOL / devUSDC example pool
const SOL = "So11111111111111111111111111111111111111112";

await probe(async () => {
  const signer = k.createNoopSigner(k.address(PAYER));
  const rpc = k.createSolanaRpc(RPC);
  const order = { inputAmount: 1_000_000n, mint: k.address(SOL) };
  const deployment = o.WhirlpoolDeployment?.devnet;
  if (!deployment) await o.setWhirlpoolsConfig("solanaDevnet"); // the way to pick devnet before version 8
  const { instructions } = deployment
    ? await o.swapInstructions(rpc, order, k.address(POOL), { slippageToleranceBps: 500, signer, whirlpoolDeployment: deployment })
    : await o.swapInstructions(rpc, order, k.address(POOL), 500, signer);
  return kit(k, instructions);
});
