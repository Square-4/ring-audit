import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { getBase58Decoder, getBase58Encoder } from "@solana/kit";
import { initializePoseidon } from "@heliuslabs/spr";
import {
  decodeReceipt, encodeReceipt, parseReceipt, poolOutputs, receiptCommitment, transactOutputs, verifyReceipt,
  type RawTransaction, type Receipt, type ReceiptChain,
} from "./receipt.ts";

// A real 0.01 SOL private payment on devnet, exactly as the public RPC returns it.
const { tx, receipt } = JSON.parse(
  fs.readFileSync(new URL("./fixtures/payment.json", import.meta.url), "utf8"),
) as { tx: RawTransaction; receipt: Receipt };
await initializePoseidon();

const chain = (over: Partial<ReceiptChain> = {}): ReceiptChain => ({
  getTransaction: async () => structuredClone(tx),
  getRegisteredKey: async () => receipt.toNullifierPk,
  ...over,
});
const verdict = async (r: Receipt, c = chain()) => (await verifyReceipt(r, c)).verdict;
const OTHER = "EwrLAL".padEnd(43, "1");

test("a real payment is paid", async () => {
  const rep = await verifyReceipt(receipt, chain());
  assert.equal(rep.verdict, "paid");
  assert.equal(rep.amount, "0.01 SOL");
  assert.ok(rep.checks.every((c) => c.state === "pass"));
});

test("changing any field is refused", async () => {
  const flip = (h: string) => (h[5] === "0" ? "1" : "0");
  const changed: Partial<Receipt>[] = [
    { amount: "10000001" },
    { amount: "10000000000" },
    { to: "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW" },
    { mint: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
    { tree: 1 },
    { blinding: receipt.blinding.slice(0, 5) + flip(receipt.blinding) + receipt.blinding.slice(6) },
    { toNullifierPk: receipt.toNullifierPk.slice(0, 5) + flip(receipt.toNullifierPk) + receipt.toNullifierPk.slice(6) },
  ];
  for (const c of changed) {
    assert.equal(await verdict({ ...receipt, ...c }), "not-proven", JSON.stringify(c));
  }
});

test("a failed or missing transaction proves nothing", async () => {
  const failed = { ...tx, meta: { ...tx.meta!, err: { InstructionError: [0, { Custom: 1 }] } } };
  assert.equal(await verdict(receipt, chain({ getTransaction: async () => failed })), "not-proven");
  assert.equal(await verdict(receipt, chain({ getTransaction: async () => null })), "not-proven");
});

test("a server problem is never reported as a bad receipt", async () => {
  const down = async () => { throw new Error("503"); };
  assert.equal(await verdict(receipt, chain({ getTransaction: down })), "could-not-check");
  assert.equal(await verdict(receipt, chain({ getRegisteredKey: down })), "paid-recipient-unconfirmed");
});

test("money locked to a key the recipient never published", async () => {
  assert.equal(await verdict(receipt, chain({ getRegisteredKey: async () => undefined })), "paid-recipient-unconfirmed");
  assert.equal(await verdict(receipt, chain({ getRegisteredKey: async () => "00".repeat(32) })), "not-proven");
});

/** A transact instruction with one honest output, whose ciphertext and message carry `hidden`. */
function transactWith(honest: Uint8Array, hidden: Uint8Array): Uint8Array {
  const some = (b: Uint8Array) => [b.length & 255, b.length >> 8, ...b];
  return Uint8Array.from([
    16, ...new Uint8Array(8 + 33 + 16), 0, 0, 0,
    1, ...honest, 1, 0, 1, ...some(hidden),
    1, ...hidden, ...some(hidden),
  ]);
}

test("a fake fingerprint hidden in a message or ciphertext does not count", async () => {
  const fake = { ...receipt, amount: "10000000000" };
  const hidden = Uint8Array.from(Buffer.from(receiptCommitment(fake), "hex"));
  const honest = new Uint8Array(32).fill(7);
  const data = transactWith(honest, hidden);
  assert.ok(Buffer.from(data).includes(Buffer.from(hidden)));
  assert.deepEqual(transactOutputs(data), ["07".repeat(32)]);

  const evil = structuredClone(tx) as any;
  evil.meta.innerInstructions = [];
  evil.transaction.message.instructions[0].data = getBase58Decoder().decode(data);
  assert.equal(await verdict(fake, chain({ getTransaction: async () => evil })), "not-proven");
});

test("the same bytes sent to another program do not count", async () => {
  const evil = structuredClone(tx) as any;
  const ix = evil.transaction.message.instructions[0];
  evil.transaction.message.accountKeys[ix.programIdIndex] = OTHER;
  evil.meta.innerInstructions = [];
  assert.deepEqual(poolOutputs(evil), []);
  assert.equal(await verdict(receipt, chain({ getTransaction: async () => evil })), "not-proven");
});

test("an instruction layout it does not know is an error, not a guess", () => {
  const real = new Uint8Array(getBase58Encoder().encode((tx.transaction.message.instructions[0] as any).data));
  assert.equal(transactOutputs(real).length >= 2, true);
  assert.throws(() => transactOutputs(real.subarray(0, 100)), /shorter/);
  assert.throws(() => transactOutputs(Uint8Array.from([15, ...real.subarray(1)])), /not a transact/);
});

test("receipt links survive a round trip and junk is refused", () => {
  const code = encodeReceipt(receipt);
  assert.match(code, /^[\w-]+$/);
  assert.deepEqual(decodeReceipt(code), receipt);
  assert.deepEqual(decodeReceipt(` https://example.test/#r=${code}\n`), receipt);
  for (const bad of ["", "hello", code.slice(0, -20), "x".repeat(5000), btoa("[]"), btoa("null")]) {
    assert.throws(() => decodeReceipt(bad), /not a RingAudit receipt/);
  }
  for (const bad of [
    { amount: "0" }, { amount: "-5" }, { amount: "1e9" }, { amount: "18446744073709551616" }, { tree: 65536 },
    { to: "<img src=x>" }, { signature: "javascript:alert(1)" }, { network: "mainnet" }, { v: 2 }, { blinding: "zz" },
  ]) {
    assert.throws(() => parseReceipt({ ...receipt, ...bad }), Error, JSON.stringify(bad));
  }
});

test("a receipt carries no key and nothing extra", () => {
  const withExtra = parseReceipt({ ...receipt, viewingKeyHex: "aa".repeat(32) });
  assert.deepEqual(Object.keys(withExtra).sort(), Object.keys(receipt).sort());
});
