import fs from "node:fs";
import path from "node:path";
import { connectDevnet } from "./lib/spr.ts";
import { inspectViewingBundle, resultToCsv, type ViewingBundle } from "./lib/auditor.ts";

async function main(): Promise<void> {
  const arg = process.argv[2] ?? path.join(".keys", "latest-bundle.json");
  const file = path.resolve(arg);
  if (!fs.existsSync(file)) {
    console.error(`not found: ${file}`);
    console.error("usage: npm run audit -- <bundle.json>");
    process.exit(1);
  }

  const bundle = JSON.parse(fs.readFileSync(file, "utf8")) as ViewingBundle;
  const client = await connectDevnet();
  const res = await inspectViewingBundle(client, bundle);

  console.log("label:", res.label);
  console.log("scanned:", res.scannedEvents, "| matched:", res.matchedTxs);
  console.log("inflows:", res.inflowsSol, "SOL | outflows:", res.outflowsSol, "SOL | net:", res.netSol, "SOL");
  console.log("hashes_ok:", res.allHashesMatch);
  if (res.unverifiedOutputs > 0) {
    console.log("not counted:", res.unverifiedOutputs, "output(s) that do not belong to this address");
  }

  for (const tx of res.txs) {
    console.log(`  ${tx.signature} slot=${tx.slot} authored=${tx.authored} delta=${tx.netDeltaSol}`);
    for (const s of tx.decodedSlots) {
      console.log(`    slot[${s.index}] ${s.kind} ${s.sol} SOL match=${s.hashMatch}`);
    }
  }

  const csvOut = file.replace(/\.json$/i, ".csv");
  fs.writeFileSync(csvOut, resultToCsv(res));
  console.log("csv:", csvOut);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
