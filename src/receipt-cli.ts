import fs from "node:fs";
import { inspectViewingBundle, type ViewingBundle } from "./lib/auditor.ts";
import { createReceipt } from "./lib/make-receipt.ts";
import { decodeReceipt, encodeReceipt, verifyReceipt } from "./lib/receipt.ts";
import { connectDevnet } from "./lib/spr.ts";

const [mode, ...args] = process.argv.slice(2);

async function main(): Promise<void> {
  if (mode === "verify" && args[0]) {
    const rep = await verifyReceipt(decodeReceipt(args[0]));
    console.log(`${rep.verdict}: ${rep.amount} to ${rep.receipt.to}`);
    if (rep.blockTime) console.log("when:", new Date(rep.blockTime * 1000).toISOString());
    for (const c of rep.checks) console.log(`  [${c.state}] ${c.name}: ${c.detail}`);
    if (!rep.verdict.startsWith("paid")) process.exitCode = 1;
    return;
  }
  const [file, signature, recipient] = args;
  if (mode !== "make" || !file || !signature) {
    console.error("usage: npm run receipt -- <bundle.json> <signature> [recipient shielded address]");
    console.error("       npm run verify -- <receipt link or code>");
    process.exit(1);
  }
  const bundle = JSON.parse(fs.readFileSync(file, "utf8")) as ViewingBundle;
  const client = await connectDevnet();
  const seen = await inspectViewingBundle(client, { ...bundle, signatures: [signature] });
  const slot = seen.txs
    .find((t) => t.signature === signature)
    ?.decodedSlots.find((s) => s.kind === "receipt" || s.kind === "sent");
  if (!slot) throw new Error("this key did not send or receive a private payment in that transaction");
  console.log(encodeReceipt(await createReceipt(client, bundle, signature, slot.index, recipient)));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
