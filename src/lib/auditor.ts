import type { Address, Signature } from "@solana/kit";
import { ShieldedAddress, ViewingKey, initializePoseidon } from "@heliuslabs/spr";
import type { SprClient } from "@heliuslabs/spr/client";
import { DEFAULT_TREE_ID } from "@heliuslabs/spr/interface";
import { X25519PublicKey } from "@heliuslabs/spr/keypair";
import {
  AssetRegistry,
  Data,
  EncryptedScheme,
  Utxo,
  Wallet,
  decodeConfidential,
  decodeOutputData,
  decodeProofless,
  type IndexedShieldedTransaction,
} from "@heliuslabs/spr/transaction";
import { backfillAssetRegistry } from "@heliuslabs/spr/wallet";
import { retryTransient, type TimingLog } from "./spr.ts";

export interface ViewingBundle {
  readonly label?: string;
  readonly shieldedAddressHex: string;
  readonly viewingKeyHex: string;
  readonly signatures?: readonly string[];
}

export interface ChainSlot {
  readonly index: number;
  readonly encoding: string;
  readonly bytes: number;
  readonly commitmentHex: string;
}

/** "unverified" = a public deposit whose commitment does not recompute for this address; never counted. */
export type SlotKind = "deposit" | "receipt" | "change" | "sent" | "unverified";

export interface DecodedSlot {
  readonly index: number;
  readonly kind: SlotKind;
  readonly scheme: string;
  readonly asset: string;
  readonly lamports: string;
  readonly sol: string;
  readonly onChainCommitment: string;
  readonly computedCommitment?: string;
  readonly hashMatch: boolean | null;
  readonly counterpartyPk?: string;
}

export interface InspectedTx {
  readonly signature: string;
  readonly slot: string;
  readonly authored: boolean;
  readonly nullifierCount: number;
  readonly explorerUrl: string;
  readonly chainSlots: readonly ChainSlot[];
  readonly decodedSlots: readonly DecodedSlot[];
  readonly netDeltaSol: string;
}

export interface InspectResult {
  readonly label: string;
  readonly shieldedAddressHex: string;
  readonly viewingPublicKeyHex: string;
  readonly scannedEvents: number;
  readonly matchedTxs: number;
  readonly inflowsSol: string;
  readonly outflowsSol: string;
  readonly netSol: string;
  readonly allHashesMatch: boolean;
  /** Outputs shown but left out of every total because they do not belong to this address. */
  readonly unverifiedOutputs: number;
  readonly txs: readonly InspectedTx[];
  readonly timings: readonly TimingLog[];
}

function toHex(b: Uint8Array): string {
  return Buffer.from(b).toString("hex");
}

export function parseHex(hex: string, bytes: number, field: string): Uint8Array {
  const s = hex.trim();
  if (!/^[0-9a-fA-F]+$/.test(s) || s.length !== bytes * 2) {
    throw new Error(`${field}: expected ${bytes * 2} hex chars (${bytes} bytes)`);
  }
  return new Uint8Array(Buffer.from(s, "hex"));
}

export function lamportsToSol(lamports: bigint): string {
  const neg = lamports < 0n;
  const v = neg ? -lamports : lamports;
  const whole = v / 1_000_000_000n;
  const frac = (v % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  const out = frac ? `${whole}.${frac}` : `${whole}.0`;
  return neg ? `-${out}` : out;
}

function lookupAsset(assets: AssetRegistry, assetId: bigint): { address?: Address; label: string } {
  try {
    const addr = assets.resolve(assetId);
    return { address: addr, label: addr };
  } catch {
    return { label: `asset#${assetId}` };
  }
}

export function deriveTxKeyIfAuthor(tx: IndexedShieldedTransaction, vk: ViewingKey): ViewingKey | undefined {
  const pub = tx.txViewingPublicKey;
  const firstNullifier = tx.nullifiers[0];
  if (!pub || !firstNullifier) return undefined;
  const txKey = vk.transactionViewingKey(firstNullifier);
  if (Buffer.from(txKey.publicKey().toBytes()).equals(Buffer.from(pub.toBytes()))) {
    return txKey;
  }
  txKey.destroy();
  return undefined;
}

function decodeSlot(
  tx: IndexedShieldedTransaction,
  index: number,
  addr: ShieldedAddress,
  vk: ViewingKey,
  txAuthorKey: ViewingKey | undefined,
  assets: AssetRegistry,
): DecodedSlot | undefined {
  const slot = tx.outputSlots[index];
  if (!slot) return undefined;

  let frame: ReturnType<typeof decodeOutputData>;
  try {
    frame = decodeOutputData(slot.payload);
  } catch {
    return undefined;
  }

  const treeId = slot.outputContext.treeId ?? DEFAULT_TREE_ID;
  const onChainCommitment = toHex(slot.outputContext.hash);

  if (frame.encoding === "plaintext" && frame.scheme === EncryptedScheme.proofless) {
    try {
      const dep = decodeProofless(frame.body);
      const recs: Array<{ kind: "ringData" | "utxoData" | "memo"; bytes: Uint8Array }> = [];
      if (dep.ringData) recs.push({ kind: "ringData", bytes: dep.ringData });
      if (dep.utxoData) recs.push({ kind: "utxoData", bytes: dep.utxoData });
      if (dep.memo) recs.push({ kind: "memo", bytes: dep.memo });

      const utxo = new Utxo({
        owner: addr.signingPublicKey,
        asset: dep.asset,
        amount: dep.amount,
        blinding: dep.blinding,
        data: new Data(recs),
        ...(dep.ringProgramId ? { ringProgramId: dep.ringProgramId } : {}),
      });
      // Deposits are public, so anyone's can be decoded here. Only the commitment, which binds
      // the owner's keys, shows whose it is.
      const computed = utxo.hash(addr.nullifierPublicKey, treeId, dep.dataHash, dep.ringDataHash);
      const isOurs = Buffer.from(computed).equals(Buffer.from(slot.outputContext.hash));
      return {
        index,
        kind: isOurs ? "deposit" : "unverified",
        scheme: "proofless",
        asset: utxo.asset,
        lamports: utxo.amount.toString(),
        sol: lamportsToSol(utxo.amount),
        onChainCommitment,
        computedCommitment: toHex(computed),
        hashMatch: isOurs,
      };
    } catch {
      return undefined;
    }
  }

  if (
    frame.encoding === "encrypted" &&
    (frame.scheme === EncryptedScheme.confidential ||
      frame.scheme === EncryptedScheme.ringConfidential)
  ) {
    if (!tx.txViewingPublicKey || !tx.salt || frame.body.length < 33) return undefined;

    const scheme =
      frame.scheme === EncryptedScheme.ringConfidential ? "ring_confidential" : "confidential";
    const embeddedPk = X25519PublicKey.fromBytes(frame.body.subarray(0, 33));
    const ct = frame.body.subarray(33);

    try {
      const pt = vk.decryptUtxo(ct, tx.txViewingPublicKey, tx.salt, index);
      const decoded = decodeConfidential(pt);
      const asset = lookupAsset(assets, decoded.assetId);
      if (asset.address) {
        const utxo = new Utxo({
          owner: addr.signingPublicKey,
          asset: asset.address,
          amount: decoded.amount,
          blinding: decoded.blinding,
          ...(decoded.ringProgramId ? { ringProgramId: decoded.ringProgramId } : {}),
        });
        const computed = utxo.hash(addr.nullifierPublicKey, treeId);
        if (Buffer.from(computed).equals(Buffer.from(slot.outputContext.hash))) {
          return {
            index,
            kind: txAuthorKey ? "change" : "receipt",
            scheme,
            asset: asset.label,
            lamports: decoded.amount.toString(),
            sol: lamportsToSol(decoded.amount),
            onChainCommitment,
            computedCommitment: toHex(computed),
            hashMatch: true,
          };
        }
      }
    } catch {
      // fall through to sender-side decryption when authored by this key
    }

    if (txAuthorKey) {
      try {
        const pt = txAuthorKey.decryptSlotEphemeral(embeddedPk, ct, tx.salt, index);
        const decoded = decodeConfidential(pt);
        const asset = lookupAsset(assets, decoded.assetId);
        return {
          index,
          kind: "sent",
          scheme,
          asset: asset.label,
          lamports: decoded.amount.toString(),
          sol: lamportsToSol(decoded.amount),
          onChainCommitment,
          hashMatch: null,
          counterpartyPk: toHex(embeddedPk.toBytes()),
        };
      } catch {
        return undefined;
      }
    }
  }

  return undefined;
}

export async function inspectViewingBundle(
  client: SprClient,
  bundle: ViewingBundle,
): Promise<InspectResult> {
  await initializePoseidon();
  const timings: TimingLog[] = [];
  const addr = ShieldedAddress.fromBytes(parseHex(bundle.shieldedAddressHex, 99, "shieldedAddressHex"));
  const vk = ViewingKey.fromBytes(
    parseHex(bundle.viewingKeyHex, 32, "viewingKeyHex") as Parameters<typeof ViewingKey.fromBytes>[0],
  );
  const tmp = new Wallet({ identity: addr });
  let assets: AssetRegistry = tmp.registry;

  try {
    const matches = Buffer.from(vk.publicKey().toBytes()).equals(
      Buffer.from(addr.viewingPublicKey.toBytes()),
    );
    if (!matches) {
      throw new Error("viewingKeyHex does not match shieldedAddressHex");
    }

    try {
      await backfillAssetRegistry(tmp, client);
      assets = tmp.registry;
    } catch {
      // SOL stays registered even if SPL backfill fails
    }

    const tags = [addr.confidentialViewTag(), vk.recipientBootstrapViewTag()];
    const t0 = performance.now();
    const res = await retryTransient(() => client.getShieldedTransactionsByTags({ tags }));
    const events = res.data.flatMap((d) => d.events);
    timings.push({
      op: "photon.getShieldedTransactionsByTags",
      ms: Math.round(performance.now() - t0),
      note: `${events.length} event(s)`,
    });

    const bySig = new Map<string, IndexedShieldedTransaction>();
    for (const ev of events) bySig.set(ev.txSignature, ev);

    for (const sig of bundle.signatures ?? []) {
      const cleanSig = sig.trim();
      if (!cleanSig || bySig.has(cleanSig)) continue;
      const t1 = performance.now();
      const bySigRes = await retryTransient(() =>
        client.getShieldedTransactionsBySignature(cleanSig as Signature),
      );
      timings.push({
        op: `photon.getBySignature(${cleanSig.slice(0, 8)}...)`,
        ms: Math.round(performance.now() - t1),
        note: `${bySigRes.transactions.length} event(s)`,
      });
      for (const item of bySigRes.transactions) {
        bySig.set(item.transaction.txSignature, item.transaction);
      }
    }

    const txs: InspectedTx[] = [];
    let inflows = 0n;
    let outflows = 0n;
    let checkedHashes = 0;
    let unverified = 0;

    for (const tx of bySig.values()) {
      const authorKey = deriveTxKeyIfAuthor(tx, vk);
      try {
        const chainSlots: ChainSlot[] = [];
        const decodedSlots: DecodedSlot[] = [];

        for (let i = 0; i < tx.outputSlots.length; i++) {
          const s = tx.outputSlots[i]!;
          let encoding = "unknown";
          try {
            encoding = decodeOutputData(s.payload).encoding;
          } catch {
            // ignore
          }
          chainSlots.push({
            index: i,
            encoding,
            bytes: s.payload.length,
            commitmentHex: toHex(s.outputContext.hash),
          });

          const dec = decodeSlot(tx, i, addr, vk, authorKey, assets);
          if (dec) {
            decodedSlots.push(dec);
            if (dec.hashMatch === true) checkedHashes++;
            if (dec.kind === "unverified") unverified++;
            const amt = BigInt(dec.lamports);
            if (dec.kind === "deposit" || dec.kind === "receipt") inflows += amt;
            else if (dec.kind === "sent") outflows += amt;
          }
        }

        if (decodedSlots.length > 0) {
          const delta = decodedSlots.reduce((sum, s) => {
            const amt = BigInt(s.lamports);
            if (s.kind === "deposit" || s.kind === "receipt") return sum + amt;
            if (s.kind === "sent") return sum - amt;
            return sum;
          }, 0n);

          txs.push({
            signature: tx.txSignature,
            slot: tx.slot.toString(),
            authored: authorKey !== undefined,
            nullifierCount: tx.nullifiers.length,
            explorerUrl: `https://solscan.io/tx/${tx.txSignature}?cluster=devnet`,
            chainSlots,
            decodedSlots,
            netDeltaSol: lamportsToSol(delta),
          });
        }
      } finally {
        authorKey?.destroy();
      }
    }

    return {
      label: bundle.label?.trim() || "devnet-inspect",
      shieldedAddressHex: bundle.shieldedAddressHex.trim(),
      viewingPublicKeyHex: toHex(vk.publicKey().toBytes()),
      scannedEvents: bySig.size,
      matchedTxs: txs.filter((t) => t.decodedSlots.some((s) => s.kind !== "unverified")).length,
      inflowsSol: lamportsToSol(inflows),
      outflowsSol: lamportsToSol(outflows),
      netSol: lamportsToSol(inflows - outflows),
      allHashesMatch: unverified === 0 && checkedHashes > 0,
      unverifiedOutputs: unverified,
      txs,
      timings,
    };
  } finally {
    vk.destroy();
  }
}

export function resultToCsv(res: InspectResult): string {
  const cols = "signature,slot,slot_index,kind,scheme,asset,lamports,sol,hash_match,commitment";
  const rows = [cols];
  for (const tx of res.txs) {
    for (const s of tx.decodedSlots) {
      rows.push(
        [
          tx.signature,
          tx.slot,
          String(s.index),
          s.kind,
          s.scheme,
          s.asset,
          s.lamports,
          s.sol,
          s.hashMatch === null ? "sender_ephemeral" : String(s.hashMatch),
          s.onChainCommitment,
        ].join(","),
      );
    }
  }
  return rows.join("\n") + "\n";
}
