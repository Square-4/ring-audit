import type { Signature } from "@solana/kit";
import { ShieldedAddress, ViewingKey, Wallet, initializePoseidon } from "@heliuslabs/spr";
import type { SprClient } from "@heliuslabs/spr/client";
import { DEFAULT_TREE_ID } from "@heliuslabs/spr/interface";
import { X25519PublicKey } from "@heliuslabs/spr/keypair";
import { EncryptedScheme, decodeConfidential, decodeOutputData } from "@heliuslabs/spr/transaction";
import { backfillAssetRegistry } from "@heliuslabs/spr/wallet";
import { deriveTxKeyIfAuthor, parseHex, type ViewingBundle } from "./auditor.ts";
import { addressFromBytes, hex, receiptCommitment, type Receipt } from "./receipt.ts";
import { retryTransient } from "./spr.ts";

/**
 * Opens one payment with the holder's viewing key and returns a receipt for it. The key stays here.
 * The payer must also pass the recipient's shielded address, because the ciphertext does not hold it.
 */
export async function createReceipt(
  client: SprClient,
  bundle: ViewingBundle,
  signature: string,
  outputIndex: number,
  recipientHex?: string,
): Promise<Receipt> {
  await initializePoseidon();
  const own = ShieldedAddress.fromBytes(parseHex(bundle.shieldedAddressHex, 99, "shieldedAddressHex"));
  const vk = ViewingKey.fromBytes(
    parseHex(bundle.viewingKeyHex, 32, "viewingKeyHex") as Parameters<typeof ViewingKey.fromBytes>[0],
  );
  try {
    const res = await retryTransient(() => client.getShieldedTransactionsBySignature(signature as Signature));
    const tx = res.transactions.map((t) => t.transaction).find((t) => t.txSignature === signature);
    const slot = tx?.outputSlots[outputIndex];
    if (!tx || !slot) throw new Error("expected a private payment with that output number");
    const frame = decodeOutputData(slot.payload);
    if (frame.encoding !== "encrypted" || frame.scheme !== EncryptedScheme.confidential) {
      throw new Error("expected a private payment; deposits are public already and need no receipt");
    }
    if (!tx.txViewingPublicKey || !tx.salt) throw new Error("expected a private payment");

    const embedded = X25519PublicKey.fromBytes(frame.body.subarray(0, 33));
    const ct = frame.body.subarray(33);
    const onChain = hex(slot.outputContext.hash);
    const authorKey = deriveTxKeyIfAuthor(tx, vk);
    try {
      const mine = hex(embedded.toBytes()) === hex(vk.publicKey().toBytes());
      if (mine && authorKey) throw new Error("expected a payment; this output is your own change");
      if (!mine && !authorKey) throw new Error("expected a payment you sent or received; this key cannot open it");
      if (!mine && !recipientHex) throw new Error("expected the recipient's shielded address (198 hex chars)");
      const to = mine
        ? own
        : ShieldedAddress.fromBytes(parseHex(recipientHex!, 99, "recipient shielded address"));

      const plain = mine
        ? vk.decryptUtxo(ct, tx.txViewingPublicKey, tx.salt, outputIndex)
        : authorKey!.decryptSlotEphemeral(embedded, ct, tx.salt, outputIndex);
      const decoded = decodeConfidential(plain);
      if (decoded.ringProgramId) throw new Error("expected a plain payment; ring-bound outputs are not supported");

      const assets = new Wallet({ identity: own });
      await backfillAssetRegistry(assets, client).catch(() => undefined);
      const receipt: Receipt = {
        v: 1,
        network: "devnet",
        signature,
        to: addressFromBytes(to.signingPublicKey.ed25519()),
        toNullifierPk: hex(to.nullifierPublicKey),
        mint: assets.registry.resolve(decoded.assetId),
        amount: decoded.amount.toString(),
        blinding: hex(decoded.blinding),
        tree: slot.outputContext.treeId ?? DEFAULT_TREE_ID,
      };
      if (receiptCommitment(receipt) !== onChain) {
        throw new Error("the recipient address does not match this payment");
      }
      return receipt;
    } finally {
      authorKey?.destroy();
    }
  } finally {
    vk.destroy();
  }
}
