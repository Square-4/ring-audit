import { createV1, mplCore } from "@metaplex-foundation/mpl-core";
import { createNoopSigner, generateSigner, publicKey, signerIdentity } from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { BLOCKHASH, PAYER, RPC, probe } from "./base.mjs";

await probe(async () => {
  const umi = createUmi(RPC).use(mplCore()).use(signerIdentity(createNoopSigner(publicKey(PAYER))));
  const tx = createV1(umi, { asset: generateSigner(umi), name: "Version check", uri: "https://example.com/nft.json" })
    .setBlockhash(BLOCKHASH)
    .build(umi);
  return umi.transactions.serialize(tx);
});
