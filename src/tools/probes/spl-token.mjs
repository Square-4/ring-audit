import * as spl from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { PAYER, probe, web3v1 } from "./base.mjs";

await probe(async () => {
  const payer = new PublicKey(PAYER);
  const mint = Keypair.generate().publicKey;
  const account = await spl.getAssociatedTokenAddress(mint, payer);
  return web3v1([
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space: spl.MINT_SIZE, lamports: 1_461_600, programId: spl.TOKEN_PROGRAM_ID }),
    spl.createInitializeMintInstruction(mint, 6, payer, null),
    spl.createAssociatedTokenAccountInstruction(payer, account, payer, mint),
    spl.createMintToInstruction(mint, account, payer, 1_000_000),
  ]);
});
