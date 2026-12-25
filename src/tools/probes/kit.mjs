import * as k from "@solana/kit";
import { PAYER, kit, probe } from "./base.mjs";

await probe(async () => {
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true); // system program: transfer
  new DataView(data.buffer).setBigUint64(4, 1000n, true);
  const payer = k.address(PAYER);
  return kit(k, [
    {
      programAddress: k.address("11111111111111111111111111111111"),
      accounts: [
        { address: payer, role: k.AccountRole.WRITABLE_SIGNER },
        { address: payer, role: k.AccountRole.WRITABLE },
      ],
      data,
    },
  ]);
});
