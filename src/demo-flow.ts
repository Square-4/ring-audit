import fs from "node:fs";
import path from "node:path";
import {
  connectDevnet,
  depositSol,
  loadWallet,
  transferPrivateSol,
  walletSummary,
  type TimingLog,
} from "./lib/spr.ts";
import { inspectViewingBundle, resultToCsv, type ViewingBundle } from "./lib/auditor.ts";

async function main(): Promise<void> {
  const logs: TimingLog[] = [];
  const client = await connectDevnet();
  const a = await loadWallet("wallet-a", "devnet-seed.json");
  const b = await loadWallet("wallet-b", "recipient-seed.json");

  const snapA = await walletSummary(client, a, logs);
  const snapB = await walletSummary(client, b, logs);
  if (snapA.publicLamports < 200_000_000n && snapA.shieldedLamports < 50_000_000n) {
    throw new Error(`fund ${a.address} on devnet first (>= 0.2 SOL)`);
  }

  let depositSig = snapA.signatures[0] ?? "";
  if (snapA.shieldedLamports < 50_000_000n) {
    const dep = await depositSol(client, a, 150_000_000n, logs);
    depositSig = dep.signature;
    console.log("deposit:", dep.signature);
  } else {
    console.log("using existing shielded balance:", Number(snapA.shieldedLamports) / 1e9, "SOL");
  }

  let transferSig = snapB.signatures[0] ?? "";
  if (snapB.shieldedLamports === 0n) {
    const tx = await transferPrivateSol(client, a, b.shieldedAddressHex, 50_000_000n, logs);
    transferSig = tx.signature;
    console.log("transfer:", tx.signature);
  } else {
    console.log("using existing wallet-b receipt:", Number(snapB.shieldedLamports) / 1e9, "SOL");
  }

  const bundle: ViewingBundle = {
    label: "wallet-b",
    shieldedAddressHex: b.shieldedAddressHex,
    viewingKeyHex: b.viewingKeyHex,
    ...(transferSig ? { signatures: [transferSig] } : {}),
  };

  const res = await inspectViewingBundle(client, bundle);
  console.log(
    `inspected ${res.matchedTxs} tx(s): inflows=${res.inflowsSol} SOL, net=${res.netSol} SOL, hashesOk=${res.allHashesMatch}`,
  );

  const outDir = path.resolve(".keys");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "latest-bundle.json"), JSON.stringify(bundle, null, 2));
  fs.writeFileSync(
    path.join(outDir, "latest-run.json"),
    JSON.stringify({ depositSig, transferSig, timings: [...logs, ...res.timings], result: res }, null, 2),
  );
  fs.writeFileSync(path.join(outDir, "latest-audit.csv"), resultToCsv(res));

  for (const l of [...logs, ...res.timings]) {
    console.log(`  ${l.op}: ${l.ms} ms (${l.note})`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
