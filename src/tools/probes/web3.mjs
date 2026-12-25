import * as w from "@solana/web3.js";
import { BLOCKHASH, PAYER, probe } from "./base.mjs";

await probe(async () => {
  const payer = new w.PublicKey(PAYER);
  const three = !("fromSecretKeySync" in w.Keypair) && w.Keypair.generate() instanceof Promise; // version 3 made keys asynchronous
  const ix = w.SystemProgram.transfer({ fromPubkey: payer, toPubkey: payer, lamports: three ? 1000n : 1000 });
  const tx = new w.Transaction({ feePayer: payer, recentBlockhash: BLOCKHASH }).add(ix);
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
});
