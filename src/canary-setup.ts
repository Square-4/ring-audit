// Makes a separate throwaway devnet wallet for the daily check, so no other key has to leave this PC.
import {
  appendTransactionMessageInstructions, assertIsSendableTransaction, createTransactionMessage, getSignatureFromTransaction, pipe,
  sendTransactionWithoutConfirmingFactory, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { connectDevnet, depositSol, loadWallet, walletSummary } from "./lib/spr.ts";

const client = await connectDevnet();
const main = await loadWallet("main", "devnet-seed.json");
const canary = await loadWallet("canary", "canary-seed.json");
let state = await walletSummary(client, canary, []);

if (state.publicLamports < 30_000_000n) {
  const { value: blockhash } = await client.solanaRpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(main.signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) =>
      appendTransactionMessageInstructions(
        [getTransferSolInstruction({ source: main.signer, destination: canary.address, amount: 60_000_000n })],
        m,
      ),
  );
  const signed = await signTransactionMessageWithSigners(message);
  assertIsSendableTransaction(signed);
  await sendTransactionWithoutConfirmingFactory({ rpc: client.solanaRpc })(signed, { commitment: "confirmed" });
  await client.confirmTransaction(getSignatureFromTransaction(signed));
}
if (state.shieldedLamports < 5_000_000n) await depositSol(client, canary, 20_000_000n, []);
state = await walletSummary(client, canary, []);
console.log("test wallet:", canary.address);
console.log(`public ${Number(state.publicLamports) / 1e9} SOL, private ${Number(state.shieldedLamports) / 1e9} SOL (devnet)`);
process.exit(0);
