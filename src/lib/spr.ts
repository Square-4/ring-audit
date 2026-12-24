import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  assertIsSendableTransaction,
  createKeyPairSignerFromPrivateKeyBytes,
  getSignatureFromTransaction,
  sendTransactionWithoutConfirmingFactory,
  signTransactionWithSigners,
  type Address,
  type KeyPairSigner,
  type Signature,
  type Transaction,
} from "@solana/kit";
import {
  LocalKeys,
  SOL_MINT,
  ShieldedAddress,
  ShieldedKeypair,
  SigningKey,
  Wallet,
  buildDepositTransaction,
  buildTransferTransaction,
  createSprClient,
  getPrivateTransactions,
  initializePoseidon,
  syncWallet,
  type Bytes32,
} from "@heliuslabs/spr";
import { SignedTeePolicy, type SprClient } from "@heliuslabs/spr/client";
import { decodeShieldedPoolError } from "@heliuslabs/spr/interface";

export interface TimingLog {
  readonly op: string;
  readonly ms: number;
  readonly note: string;
}

export interface DevnetWallet {
  readonly name: string;
  readonly signer: KeyPairSigner;
  readonly keypair: ShieldedKeypair;
  readonly viewingKeyHex: string;
  readonly shieldedAddressHex: string;
  readonly address: Address;
}

const KEYS_DIR = path.resolve(".keys");

export function getHeliusKey(): string {
  const key = process.env.HELIUS_API_KEY?.trim();
  if (!key || key === "your_helius_api_key_here") {
    throw new Error("HELIUS_API_KEY missing in .env (create one at dashboard.helius.dev)");
  }
  return key;
}

export async function connectDevnet(): Promise<SprClient> {
  const rpcUrl = `https://devnet.helius-rpc.com/?api-key=${getHeliusKey()}`;
  return createSprClient({
    solanaRpcUrl: rpcUrl,
    proverTee: SignedTeePolicy.forNetwork("devnet"),
  });
}

function loadSeed(file: string): Bytes32 {
  // The daily check runs where there is no .keys folder.
  const fromEnv = file === "canary-seed.json" ? process.env.CANARY_SEED?.trim() : undefined;
  if (fromEnv) {
    if (!/^[0-9a-f]{64}$/i.test(fromEnv)) throw new Error("CANARY_SEED is not a 64-character hex seed");
    return new Uint8Array(Buffer.from(fromEnv, "hex")) as Bytes32;
  }
  const full = path.join(KEYS_DIR, file);
  if (fs.existsSync(full)) {
    const parsed = JSON.parse(fs.readFileSync(full, "utf8")) as { seedHex: string };
    return new Uint8Array(Buffer.from(parsed.seedHex, "hex")) as Bytes32;
  }
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const seed = crypto.randomBytes(32);
  fs.writeFileSync(full, JSON.stringify({ seedHex: seed.toString("hex") }, null, 2));
  return new Uint8Array(seed) as Bytes32;
}

export async function loadWallet(name: string, seedFile: string): Promise<DevnetWallet> {
  await initializePoseidon();
  const s1 = loadSeed(seedFile);
  const s2 = new Uint8Array(s1) as Bytes32;

  const signer = await createKeyPairSignerFromPrivateKeyBytes(s1);
  const keypair = ShieldedKeypair.fromKeypair(SigningKey.fromEd25519Bytes(s2));
  s1.fill(0);
  s2.fill(0);

  const addr = keypair.shieldedAddress();
  const vk = keypair.viewingKey();
  const viewingKeyHex = Buffer.from(vk.secretBytes()).toString("hex");
  vk.destroy();

  return {
    name,
    signer,
    keypair,
    viewingKeyHex,
    shieldedAddressHex: Buffer.from(addr.toBytes()).toString("hex"),
    address: signer.address,
  };
}

export function formatPoolError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // kit wraps the program error, so the code is usually on a nested cause
  for (let e: unknown = err, depth = 0; e !== undefined && e !== null && depth < 6; depth++) {
    const text = e instanceof Error ? e.message : String(e);
    const m = /custom program error:\s*(?:0x([0-9a-f]+)|#?(\d+))/i.exec(text);
    if (m) {
      const code = m[1] ? parseInt(m[1], 16) : Number(m[2]);
      const decoded = decodeShieldedPoolError(code);
      const name = decoded.kind === "known" ? decoded.name : "unknown to this SDK version";
      return `${msg} (program error ${code}: ${name})`;
    }
    e = e instanceof Error ? e.cause : undefined;
  }
  return msg;
}

export async function timed<T>(
  logs: TimingLog[],
  op: string,
  fn: () => Promise<T>,
  noteFn?: (val: T) => string,
): Promise<T> {
  const t0 = performance.now();
  try {
    const val = await fn();
    const ms = Math.round(performance.now() - t0);
    const note = noteFn ? noteFn(val) : "ok";
    logs.push({ op, ms, note });
    return val;
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    logs.push({ op, ms, note: formatPoolError(err) });
    throw err;
  }
}

export async function retryTransient<T>(
  fn: () => Promise<T>,
  retries = 2,
  waitMs = 1200,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes("502") ||
        msg.includes("indexer") ||
        msg.includes("Stale") ||
        msg.includes("timeout");
      if (!isTransient || i === retries) throw err;
      await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw lastErr;
}

async function sendHttpAndConfirm(
  client: SprClient,
  tx: Transaction,
  signer: KeyPairSigner,
): Promise<{ signature: Signature; slot: bigint }> {
  // kit's ws confirmation hangs in node here, poll over http instead
  const sendTx = sendTransactionWithoutConfirmingFactory({ rpc: client.solanaRpc });
  const signed = await signTransactionWithSigners([signer], tx);
  assertIsSendableTransaction(signed);
  await sendTx(signed, { commitment: "confirmed" });
  const signature = getSignatureFromTransaction(signed);
  const slot = await client.confirmTransaction(signature);
  return { signature, slot };
}

export async function walletSummary(
  client: SprClient,
  w: DevnetWallet,
  logs: TimingLog[],
): Promise<{
  publicLamports: bigint;
  shieldedLamports: bigint;
  txCount: number;
  signatures: readonly string[];
}> {
  const publicLamports = await timed(
    logs,
    `rpc.getBalance(${w.name})`,
    () => client.getBalance(w.address),
    (b) => `${(Number(b) / 1e9).toFixed(4)} SOL`,
  );

  const wallet = new Wallet({ identity: w.keypair.shieldedAddress() });
  const keys = LocalKeys.fromKeypair(w.keypair, client.proofService);
  try {
    await timed(
      logs,
      `photon.syncWallet(${w.name})`,
      () => retryTransient(() => syncWallet({ client, wallet, keys })),
      (r) => `${r.storedUtxos} utxo(s)`,
    );
    const txs = getPrivateTransactions(wallet);
    return {
      publicLamports,
      shieldedLamports: wallet.balance(SOL_MINT).amount,
      txCount: txs.length,
      signatures: txs.map((t) => t.id.signature),
    };
  } finally {
    keys.destroy();
  }
}

export async function depositSol(
  client: SprClient,
  w: DevnetWallet,
  lamports: bigint,
  logs: TimingLog[],
): Promise<{ signature: Signature; slot: bigint; shieldedLamports: bigint }> {
  const wallet = new Wallet({ identity: w.keypair.shieldedAddress() });
  const keys = LocalKeys.fromKeypair(w.keypair, client.proofService);
  try {
    await timed(logs, "photon.syncWallet", () =>
      retryTransient(() => syncWallet({ client, wallet, keys })),
    );

    const tx = await timed(
      logs,
      "spr.buildDepositTransaction",
      () =>
        buildDepositTransaction({
          client,
          feePayer: w.signer.address,
          recipient: w.keypair.shieldedAddress(),
          amount: lamports,
        }),
      () => `${lamports} lamports`,
    );

    const { signature, slot } = await timed(
      logs,
      "rpc.confirmTransaction",
      () => sendHttpAndConfirm(client, tx, w.signer),
      (res) => `slot ${res.slot}`,
    );

    await timed(logs, "photon.syncWallet(requireSlot)", () =>
      retryTransient(() => syncWallet({ client, wallet, keys, config: { requireSlot: slot } })),
    );

    return {
      signature,
      slot,
      shieldedLamports: wallet.balance(SOL_MINT).amount,
    };
  } finally {
    keys.destroy();
  }
}

export async function transferPrivateSol(
  client: SprClient,
  sender: DevnetWallet,
  recipientShieldedHex: string,
  lamports: bigint,
  logs: TimingLog[],
): Promise<{ signature: Signature; slot: bigint; shieldedLamports: bigint }> {
  const wallet = new Wallet({ identity: sender.keypair.shieldedAddress() });
  const keys = LocalKeys.fromKeypair(sender.keypair, client.proofService);
  const recipient = ShieldedAddress.fromBytes(new Uint8Array(Buffer.from(recipientShieldedHex, "hex")));

  try {
    await timed(logs, "photon.syncWallet", () =>
      retryTransient(() => syncWallet({ client, wallet, keys })),
    );

    // omitting `owner` keeps the ed25519 tx-signed circuit (passing owner hits 0x1bab on devnet)
    const tx = await timed(
      logs,
      "tee.buildTransferTransaction",
      () =>
        retryTransient(() =>
          buildTransferTransaction({
            client,
            wallet,
            keys,
            feePayer: sender.signer.address,
            recipient,
            amount: lamports,
          }),
        ),
      () => `${lamports} lamports`,
    );

    const { signature, slot } = await timed(
      logs,
      "rpc.confirmTransaction",
      () => sendHttpAndConfirm(client, tx, sender.signer),
      (res) => `slot ${res.slot}`,
    );

    await timed(logs, "photon.syncWallet(requireSlot)", () =>
      retryTransient(() => syncWallet({ client, wallet, keys, config: { requireSlot: slot } })),
    );

    return {
      signature,
      slot,
      shieldedLamports: wallet.balance(SOL_MINT).amount,
    };
  } finally {
    keys.destroy();
  }
}
