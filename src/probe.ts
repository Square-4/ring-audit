// Copied next to one SDK version by version-check.ts and run there. It simulates and never sends.
import { getBase64EncodedWireTransaction, signTransactionWithSigners } from "@solana/kit";
import { LocalKeys, Wallet, buildDepositTransaction, buildTransferTransaction, syncWallet } from "@heliuslabs/spr";
import { connectDevnet, loadWallet, retryTransient } from "./lib/spr.ts";

const mode = process.argv[2];

function report(value: Record<string, unknown>): never {
  const text = JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? Number(v) : v));
  console.log(`PROBE ${text.replace(/api-key=[^"&\s\\]*/gi, "api-key=hidden")}`);
  process.exit(0);
}

try {
  const client = await connectDevnet();
  const w = await loadWallet("canary", "canary-seed.json");
  const self = w.keypair.shieldedAddress();
  const common = { client, feePayer: w.signer.address, recipient: self, amount: 1_000_000n };
  let tx;
  if (mode === "deposit") {
    tx = await buildDepositTransaction(common);
  } else {
    const wallet = new Wallet({ identity: self });
    const keys = LocalKeys.fromKeypair(w.keypair, client.proofService);
    await retryTransient(() => syncWallet({ client, wallet, keys }));
    tx = await retryTransient(() => buildTransferTransaction({ ...common, wallet, keys }));
  }
  const signed = await signTransactionWithSigners([w.signer], tx);
  const res = await client.solanaRpc
    .simulateTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", commitment: "confirmed" })
    .send();
  report({ ran: true, err: res.value.err ?? null });
} catch (e) {
  report({ ran: false, message: e instanceof Error ? e.message : String(e) });
}
