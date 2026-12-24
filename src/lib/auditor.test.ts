import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { SOL_MINT, ShieldedKeypair, initializePoseidon } from "@heliuslabs/spr";
import type { SprClient } from "@heliuslabs/spr/client";
import { DEFAULT_TREE_ID } from "@heliuslabs/spr/interface";
import { Utxo, decodeOutputData, decodeProofless } from "@heliuslabs/spr/transaction";
import { inspectViewingBundle, lamportsToSol, resultToCsv, type InspectResult } from "./auditor.ts";
import { formatPoolError, loadWallet, retryTransient } from "./spr.ts";

test("rejects mismatched viewing key", async () => {
  await initializePoseidon();
  const a = ShieldedKeypair.generate();
  const b = ShieldedKeypair.generate();
  const vk = b.viewingKey();

  await assert.rejects(
    () =>
      inspectViewingBundle({} as SprClient, {
        shieldedAddressHex: Buffer.from(a.shieldedAddress().toBytes()).toString("hex"),
        viewingKeyHex: Buffer.from(vk.secretBytes()).toString("hex"),
      }),
    /does not match/,
  );

  vk.destroy();
  a.destroy();
  b.destroy();
});

test("rejects bad hex length", async () => {
  await assert.rejects(
    () =>
      inspectViewingBundle({} as SprClient, {
        shieldedAddressHex: "deadbeef",
        viewingKeyHex: "00".repeat(32),
      }),
    /expected 198 hex chars/,
  );
});

test("formats csv rows", () => {
  const sample: InspectResult = {
    label: "wallet-a",
    shieldedAddressHex: "01".repeat(99),
    viewingPublicKeyHex: "04".repeat(33),
    scannedEvents: 1,
    matchedTxs: 1,
    inflowsSol: "0.15",
    outflowsSol: "0.05",
    netSol: "0.1",
    allHashesMatch: true,
    unverifiedOutputs: 0,
    timings: [],
    txs: [
      {
        signature: "sig123",
        slot: "100",
        authored: true,
        nullifierCount: 1,
        explorerUrl: "https://solscan.io/tx/sig123?cluster=devnet",
        chainSlots: [],
        netDeltaSol: "-0.05",
        decodedSlots: [
          {
            index: 0,
            kind: "change",
            scheme: "confidential",
            asset: "11111111111111111111111111111111",
            lamports: "100000000",
            sol: "0.1",
            onChainCommitment: "aa",
            computedCommitment: "aa",
            hashMatch: true,
          },
          {
            index: 1,
            kind: "sent",
            scheme: "confidential",
            asset: "11111111111111111111111111111111",
            lamports: "50000000",
            sol: "0.05",
            onChainCommitment: "bb",
            hashMatch: null,
          },
        ],
      },
    ],
  };

  const lines = resultToCsv(sample).trim().split("\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[1]!.includes("sig123,100,0,change,confidential"));
  assert.ok(lines[2]!.includes(",0.05,sender_ephemeral,bb"));
});

test("formats lamports", () => {
  assert.equal(lamportsToSol(50_000_000n), "0.05");
  assert.equal(lamportsToSol(-50_000_000n), "-0.05");
  assert.equal(lamportsToSol(1_000_000_000n), "1.0");
});

test("retries transient 502 errors only", async () => {
  let n = 0;
  const ok = await retryTransient(
    async () => {
      if (++n < 2) throw new Error("502 indexer_unavailable");
      return "ok";
    },
    2,
    5,
  );
  assert.equal(ok, "ok");
  assert.equal(n, 2);

  let m = 0;
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          m++;
          throw new Error("bad sig");
        },
        2,
        5,
      ),
    /bad sig/,
  );
  assert.equal(m, 1);
});

test("loadWallet initializes poseidon standalone", async () => {
  const w = await loadWallet("tmp", "test-ephemeral-actor.json");
  assert.equal(w.viewingKeyHex.length, 64);
  assert.equal(w.shieldedAddressHex.length, 198);
  const p = path.resolve(".keys", "test-ephemeral-actor.json");
  if (fs.existsSync(p)) fs.unlinkSync(p);
});

// A real 0.15 SOL devnet deposit (slot 532356440). Deposits are public, so any key can decode it.
const DEPOSIT_SIG =
  "65ohXkQ6UWGiiLWY9APPC3ZbKRSmANFTy1WBXpXzzUgv3tZfL51zzW3QrZkp33DGJbqh3V714D3VJQma8YwUayB7";
const DEPOSIT_HASH = "30305204a75dbe3df22b6491bad52a2708ac34552e65195cb7a87bd60cedde64";
const DEPOSIT_PAYLOAD =
  "006f000000002adff8a0435cc9d0738a999a0dffdc56827865db5998b1496687666cf4057d76006374921ccde265c3410bdfe66190065d9972ef5698d2e440bb106b960cf0e2" +
  "000000000000000000000000000000000000000000000000000000000000000080d1f00800000000000000000000";

function clientWithDeposit(hash: Uint8Array): SprClient {
  const transaction = {
    txSignature: DEPOSIT_SIG,
    slot: 532356440n,
    nullifiers: [],
    outputSlots: [
      {
        payload: new Uint8Array(Buffer.from(DEPOSIT_PAYLOAD, "hex")),
        outputContext: { hash, treeId: DEFAULT_TREE_ID },
      },
    ],
  };
  return {
    getShieldedTransactionsByTags: async () => ({ data: [] }),
    getShieldedTransactionsBySignature: async () => ({ transactions: [{ transaction }] }),
  } as unknown as SprClient;
}

function bundleFor(k: ShieldedKeypair) {
  const vk = k.viewingKey();
  const viewingKeyHex = Buffer.from(vk.secretBytes()).toString("hex");
  vk.destroy();
  return {
    shieldedAddressHex: Buffer.from(k.shieldedAddress().toBytes()).toString("hex"),
    viewingKeyHex,
    signatures: [DEPOSIT_SIG],
  };
}

test("does not count someone else's deposit", async () => {
  await initializePoseidon();
  const stranger = ShieldedKeypair.generate();
  const chainHash = new Uint8Array(Buffer.from(DEPOSIT_HASH, "hex"));
  const res = await inspectViewingBundle(clientWithDeposit(chainHash), bundleFor(stranger));

  assert.equal(res.inflowsSol, "0.0");
  assert.equal(res.netSol, "0.0");
  assert.equal(res.matchedTxs, 0);
  assert.equal(res.unverifiedOutputs, 1);
  assert.equal(res.allHashesMatch, false);
  assert.equal(res.txs[0]!.netDeltaSol, "0.0");
  assert.equal(res.txs[0]!.decodedSlots[0]!.kind, "unverified");
  stranger.destroy();
});

test("counts your own deposit", async () => {
  await initializePoseidon();
  const owner = ShieldedKeypair.generate();
  const addr = owner.shieldedAddress();
  const dep = decodeProofless(decodeOutputData(new Uint8Array(Buffer.from(DEPOSIT_PAYLOAD, "hex"))).body);
  const utxo = new Utxo({
    owner: addr.signingPublicKey,
    asset: SOL_MINT,
    amount: dep.amount,
    blinding: dep.blinding,
  });
  const ownHash = utxo.hash(addr.nullifierPublicKey, DEFAULT_TREE_ID);
  const res = await inspectViewingBundle(clientWithDeposit(ownHash), bundleFor(owner));

  assert.equal(res.inflowsSol, "0.15");
  assert.equal(res.matchedTxs, 1);
  assert.equal(res.unverifiedOutputs, 0);
  assert.equal(res.allHashesMatch, true);
  owner.destroy();
});

test("names the program error hidden on a nested cause", () => {
  const err = new Error("Transaction simulation failed", {
    cause: new Error("custom program error: #7091"),
  });
  assert.equal(
    formatPoolError(err),
    "Transaction simulation failed (program error 7091: MissingAttestation)",
  );
  assert.equal(formatPoolError(new Error("plain")), "plain");
});
