import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ShieldedKeypair, initializePoseidon } from "@heliuslabs/spr";
import type { SprClient } from "@heliuslabs/spr/client";
import { inspectViewingBundle, lamportsToSol, resultToCsv, type InspectResult } from "./auditor.ts";
import { loadWallet, retryTransient } from "./spr.ts";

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
