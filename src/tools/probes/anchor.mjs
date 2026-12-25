import * as anchor from "@anchor-lang/core";
import { PAYER, RPC, probe } from "./base.mjs";

const PROGRAM = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN"; // Meteora publishes this program's description on devnet

await probe(async () => {
  const { Connection, Keypair, PublicKey } = anchor.web3;
  const payer = new PublicKey(PAYER);
  const provider = new anchor.AnchorProvider(new Connection(RPC, "confirmed"), { publicKey: payer, signTransaction: async (t) => t, signAllTransactions: async (t) => t }, {});
  const program = await anchor.Program.at(PROGRAM, provider);
  const tx = await program.methods
    .createPartnerMetadata({ padding: Array(96).fill(0), name: "check", website: "", logo: "" })
    .accounts({ payer, feeClaimer: Keypair.generate().publicKey })
    .transaction();
  tx.feePayer = payer;
  tx.recentBlockhash = "11111111111111111111111111111111";
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
});
