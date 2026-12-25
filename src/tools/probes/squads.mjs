import * as multisig from "@sqds/multisig";
import { Keypair, PublicKey } from "@solana/web3.js";
import { PAYER, call, probe, web3v1 } from "./base.mjs";

await probe(async () => {
  const { Permissions } = multisig.types;
  const payer = new PublicKey(PAYER);
  const createKey = Keypair.generate().publicKey;
  const [multisigPda] = multisig.getMultisigPda({ createKey });
  const [config] = multisig.getProgramConfigPda({});
  const { value } = await call("getAccountInfo", [config.toBase58(), { encoding: "base64" }]);
  const [{ treasury }] = multisig.accounts.ProgramConfig.fromAccountInfo({ data: Buffer.from(value.data[0], "base64") });
  return web3v1([
    multisig.instructions.multisigCreateV2({
      createKey, multisigPda, treasury, creator: payer, configAuthority: null, rentCollector: null,
      timeLock: 0, threshold: 1, members: [{ key: payer, permissions: Permissions.all() }],
    }),
  ]);
});
