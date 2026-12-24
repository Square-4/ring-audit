// Runs in the browser and in Node: no Buffer, no API key, no viewing key.
import { address, getAddressDecoder, getAddressEncoder, getBase58Encoder, type Address } from "@solana/kit";
import { SHIELDED_POOL_PROGRAM_ID, SOL_MINT, type Bytes32 } from "@heliuslabs/spr";
import { ShieldedPublicKey, initializePoseidon } from "@heliuslabs/spr/keypair";
import { Utxo } from "@heliuslabs/spr/transaction";
import { fetchUserRecord } from "@heliuslabs/spr/wallet";

/** Everything needed to recompute one payment's commitment, and nothing that opens any other. */
export interface Receipt {
  readonly v: 1;
  readonly network: "devnet";
  readonly signature: string;
  /** Recipient's Solana address. */
  readonly to: string;
  readonly toNullifierPk: string;
  readonly mint: string;
  /** Base units, as a decimal string. */
  readonly amount: string;
  readonly blinding: string;
  readonly tree: number;
}

export type CheckState = "pass" | "fail" | "warn" | "unknown";

export interface ReceiptCheck {
  readonly name: string;
  readonly state: CheckState;
  readonly detail: string;
}

export interface ReceiptReport {
  /** "paid" only when nothing failed and the recipient's key is the one registered on chain. */
  readonly verdict: "paid" | "paid-recipient-unconfirmed" | "not-proven" | "could-not-check";
  readonly amount: string;
  readonly receipt: Receipt;
  readonly commitment: string;
  readonly signedBy?: string;
  readonly blockTime?: number;
  readonly checks: readonly ReceiptCheck[];
}

export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";
const TRANSACT_TAG = 16;
const U64_MAX = (1n << 64n) - 1n;

export function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function unhex32(s: unknown, field: string): Bytes32 {
  if (typeof s !== "string" || !/^[0-9a-f]{64}$/.test(s)) throw new Error(`receipt ${field} is damaged`);
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16)) as Bytes32;
}

export function parseReceipt(value: unknown): Receipt {
  if (typeof value !== "object" || value === null) throw new Error("this is not a RingAudit receipt");
  const r = value as Record<string, unknown>;
  if (r.v !== 1) throw new Error("this is not a RingAudit receipt, or it needs a newer version");
  if (r.network !== "devnet") throw new Error("receipt network is not devnet");
  if (typeof r.signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r.signature)) {
    throw new Error("receipt signature is damaged");
  }
  if (typeof r.amount !== "string" || !/^[1-9]\d{0,19}$/.test(r.amount) || BigInt(r.amount) > U64_MAX) {
    throw new Error("receipt amount is damaged");
  }
  if (typeof r.tree !== "number" || !Number.isInteger(r.tree) || r.tree < 0 || r.tree > 0xffff) {
    throw new Error("receipt tree is damaged");
  }
  unhex32(r.toNullifierPk, "recipient key");
  unhex32(r.blinding, "blinding");
  let to: string, mint: string;
  try {
    to = address(String(r.to));
    mint = address(String(r.mint));
  } catch {
    throw new Error("receipt address is damaged");
  }
  return {
    v: 1,
    network: "devnet",
    signature: r.signature,
    to,
    toNullifierPk: r.toNullifierPk as string,
    mint,
    amount: r.amount,
    blinding: r.blinding as string,
    tree: r.tree,
  };
}

export function encodeReceipt(r: Receipt): string {
  return btoa(JSON.stringify(r)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Accepts the bare code or a whole link with the code after `#r=`. */
export function decodeReceipt(input: string): Receipt {
  const code = input.trim().replace(/^.*#r=/s, "");
  if (code.length > 4000) throw new Error("this is not a RingAudit receipt");
  let value: unknown;
  try {
    value = JSON.parse(atob(code.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    throw new Error("this is not a RingAudit receipt, or part of the link is missing");
  }
  return parseReceipt(value);
}

export function receiptCommitment(r: Receipt): string {
  const owner = ShieldedPublicKey.fromEd25519(
    new Uint8Array(getAddressEncoder().encode(address(r.to))) as Bytes32,
  );
  const utxo = new Utxo({
    owner,
    asset: address(r.mint),
    amount: BigInt(r.amount),
    blinding: unhex32(r.blinding, "blinding") as unknown as Utxo["blinding"],
  });
  return hex(utxo.hash(unhex32(r.toNullifierPk, "recipient key"), r.tree));
}

export function formatReceiptAmount(r: Pick<Receipt, "amount" | "mint">): string {
  if (r.mint !== SOL_MINT) return `${r.amount} base units of token ${r.mint}`;
  const v = BigInt(r.amount);
  const frac = (v % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return `${v / 1_000_000_000n}${frac ? `.${frac}` : ""} SOL`;
}

/**
 * Reads the output commitments of one `transact` instruction, field by field. A plain search of
 * the bytes would also accept a commitment pasted into a message, which the pool never checks.
 */
export function transactOutputs(data: Uint8Array): string[] {
  let at = 0;
  const take = (n: number): Uint8Array => {
    if (at + n > data.length) throw new Error("transact instruction is shorter than expected");
    return data.subarray(at, (at += n));
  };
  const u8 = (): number => take(1)[0]!;
  const flag = (): boolean => {
    const b = u8();
    if (b > 1) throw new Error("transact instruction has an unknown layout");
    return b === 1;
  };
  if (u8() !== TRANSACT_TAG) throw new Error("not a transact instruction");
  take(8 + 33 + 16); // expiry, transaction viewing key, salt
  for (let n = u8(); n > 0; n--) {
    const kind = u8();
    if (kind > 3) throw new Error("transact instruction has an unknown layout");
    take(kind >= 2 ? 9 : 8);
  }
  if (flag()) take(32);
  if (flag()) take(32);
  const out: string[] = [];
  for (let n = u8(); n > 0; n--) {
    out.push(hex(take(32)));
    const tag = u8();
    if (tag > 1) throw new Error("transact instruction has an unknown layout");
    take(tag === 0 ? 32 : 1);
    if (flag()) {
      const len = u8() | (u8() << 8);
      take(len);
    }
  }
  return out;
}

interface RawInstruction {
  readonly programIdIndex: number;
  readonly data: string;
}
export interface RawTransaction {
  readonly blockTime?: number | null;
  readonly meta: {
    readonly err: unknown;
    readonly innerInstructions?: readonly { readonly instructions: readonly RawInstruction[] }[] | null;
    readonly loadedAddresses?: { readonly writable: readonly string[]; readonly readonly: readonly string[] };
  } | null;
  readonly transaction: {
    readonly message: { readonly accountKeys: readonly string[]; readonly instructions: readonly RawInstruction[] };
  };
}

/** Commitments the shielded pool itself accepted in this transaction. */
export function poolOutputs(tx: RawTransaction): string[] {
  const keys = [
    ...tx.transaction.message.accountKeys,
    ...(tx.meta?.loadedAddresses?.writable ?? []),
    ...(tx.meta?.loadedAddresses?.readonly ?? []),
  ];
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions),
  ];
  return all
    .filter((ix) => keys[ix.programIdIndex] === SHIELDED_POOL_PROGRAM_ID)
    .map((ix) => new Uint8Array(getBase58Encoder().encode(ix.data)))
    .filter((d) => d[0] === TRANSACT_TAG)
    .flatMap(transactOutputs);
}

export interface ReceiptChain {
  getTransaction(signature: string): Promise<RawTransaction | null>;
  /** The nullifier public key this address published in the on-chain registry, if any. */
  getRegisteredKey(owner: string): Promise<string | undefined>;
}

export function rpcChain(url: string = PUBLIC_DEVNET_RPC): ReceiptChain {
  const call = async (method: string, params: unknown[]): Promise<any> => {
    for (let i = 0; ; i++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(20_000),
      });
      if ((res.status === 429 || res.status >= 500) && i < 2) {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`the Solana devnet server answered ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(`the Solana devnet server said: ${body.error.message}`);
      return body.result;
    }
  };
  return {
    getTransaction: (sig) =>
      call("getTransaction", [
        sig,
        { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" },
      ]),
    async getRegisteredKey(owner) {
      const rpc = {
        async getAccount(key: Address) {
          const res = await call("getAccountInfo", [key, { encoding: "base64", commitment: "confirmed" }]);
          if (!res.value) return undefined;
          const data = Uint8Array.from(atob(res.value.data[0]), (c) => c.charCodeAt(0));
          return { ...res.value, owner: address(res.value.owner), data, lamports: BigInt(res.value.lamports) };
        },
      };
      const rec = await fetchUserRecord({ rpc: rpc as never, owner: address(owner) });
      return rec && hex(rec.nullifierPublicKey);
    },
  };
}

export async function verifyReceipt(receipt: Receipt, chain: ReceiptChain = rpcChain()): Promise<ReceiptReport> {
  await initializePoseidon();
  const commitment = receiptCommitment(receipt);
  const base = { receipt, commitment, amount: formatReceiptAmount(receipt) };
  const checks: ReceiptCheck[] = [];
  const add = (name: string, state: CheckState, detail: string) => checks.push({ name, state, detail });
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

  let tx: RawTransaction | null;
  try {
    tx = await chain.getTransaction(receipt.signature);
  } catch (e) {
    add("Transaction is on chain", "unknown", `Could not ask Solana devnet: ${reason(e)}. Try again.`);
    return { ...base, verdict: "could-not-check", checks };
  }
  if (!tx || !tx.meta) {
    add(
      "Transaction is on chain",
      "fail",
      "Solana devnet does not have this transaction. It was never sent, or it is so old that devnet deleted it.",
    );
    return { ...base, verdict: "not-proven", checks };
  }
  const signedBy = tx.transaction.message.accountKeys[0];
  const info = { ...base, ...(signedBy ? { signedBy } : {}), ...(tx.blockTime ? { blockTime: tx.blockTime } : {}) };
  if (tx.meta.err !== null) {
    add("Transaction is on chain", "fail", "The transaction is there, but it failed, so no money moved.");
    return { ...info, verdict: "not-proven", checks };
  }
  add("Transaction is on chain", "pass", "Found on Solana devnet, and it succeeded.");

  let outputs: string[];
  try {
    outputs = poolOutputs(tx);
  } catch (e) {
    add("Amount and recipient match", "unknown", `This page could not read the transaction: ${reason(e)}.`);
    return { ...info, verdict: "could-not-check", checks };
  }
  if (!outputs.includes(commitment)) {
    add(
      "Amount and recipient match",
      "fail",
      outputs.length === 0
        ? "This transaction is not a private payment."
        : "The numbers in this receipt do not give any fingerprint stored in the transaction. Something was changed.",
    );
    return { ...info, verdict: "not-proven", checks };
  }
  add(
    "Amount and recipient match",
    "pass",
    "Amount, token and recipient give exactly the fingerprint stored on chain. Changing any of them breaks it.",
  );

  try {
    const registered = await chain.getRegisteredKey(receipt.to);
    if (registered === undefined) {
      add(
        "Recipient can spend it",
        "warn",
        "This address has not published its private-payment key, so the page cannot tell if the money is locked to the recipient's real key. Ask the recipient to confirm.",
      );
      return { ...info, verdict: "paid-recipient-unconfirmed", checks };
    }
    if (registered !== receipt.toNullifierPk) {
      add(
        "Recipient can spend it",
        "fail",
        "The payment is locked to a different key than the one this address published. The recipient cannot spend it.",
      );
      return { ...info, verdict: "not-proven", checks };
    }
    add("Recipient can spend it", "pass", "Locked to the key this address published on chain.");
    return { ...info, verdict: "paid", checks };
  } catch (e) {
    add("Recipient can spend it", "unknown", `Could not read the key registry: ${reason(e)}.`);
    return { ...info, verdict: "paid-recipient-unconfirmed", checks };
  }
}

export function addressFromBytes(b: Uint8Array): string {
  return getAddressDecoder().decode(b);
}
