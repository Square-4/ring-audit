import * as m from "@magicblock-labs/ephemeral-rollups-sdk";
import { PublicKey } from "@solana/web3.js";
import { PAYER, probe, web3v1 } from "./base.mjs";

await probe(async () => {
  const payer = new PublicKey(PAYER);
  const escrow = m.escrowPdaFromEscrowAuthority(payer);
  return web3v1([m.createTopUpEscrowInstruction(escrow, payer, payer, 1_000_000)]);
});
