import { SOL_MINT, Wallet, LocalKeys, syncWallet, getPrivateTransactions } from "@heliuslabs/spr";
import { connectDevnet, loadWallet, timed, type TimingLog } from "./lib/spr.ts";

async function main(): Promise<void> {
  const logs: TimingLog[] = [];
  const client = await connectDevnet();
  const w = await loadWallet("wallet-a", "devnet-seed.json");

  console.log("address:", w.address);
  console.log("shielded:", w.shieldedAddressHex);

  const slot = await timed(logs, "rpc.getSlot", () => client.getSlot());
  const bal = await timed(logs, "rpc.getBalance", () => client.getBalance(w.address));
  console.log("slot:", slot.toString(), "| balance:", (Number(bal) / 1e9).toFixed(4), "SOL");

  try {
    await timed(logs, "tee.attestProver", () => client.attestProver());
    await timed(logs, "tee.checkProvingKeys", () => client.checkProverProvingKeys());
  } catch (err) {
    console.warn("tee check failed:", err instanceof Error ? err.message : String(err));
  }

  const wallet = new Wallet({ identity: w.keypair.shieldedAddress() });
  const keys = LocalKeys.fromKeypair(w.keypair, client.proofService);
  try {
    await timed(logs, "photon.syncWallet", () => syncWallet({ client, wallet, keys }));
    console.log("shielded SOL:", (Number(wallet.balance(SOL_MINT).amount) / 1e9).toFixed(4));
    console.log("txs:", getPrivateTransactions(wallet).length);
  } finally {
    keys.destroy();
  }

  for (const l of logs) {
    console.log(`  ${l.op}: ${l.ms} ms (${l.note})`);
  }

  if (bal === 0n) {
    console.log(`\nfund devnet SOL at https://faucet.solana.com/ -> ${w.address}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
