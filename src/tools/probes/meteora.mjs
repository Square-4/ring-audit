import * as d from "@meteora-ag/dynamic-bonding-curve-sdk";
import { PAYER, RPC, kit, probe, web3v1 } from "./base.mjs";

const SOL = "So11111111111111111111111111111111111111112";

// The plain example from Meteora's own documentation, with one fixed fee.
const curve = () =>
  d.buildCurve({
    token: { tokenType: 0, tokenBaseDecimal: 6, tokenQuoteDecimal: 9, tokenAuthorityOption: 1, totalTokenSupply: 1_000_000_000, leftover: 0 },
    fee: {
      baseFeeParams: { baseFeeMode: 0, feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 } },
      dynamicFeeEnabled: true, collectFeeMode: 0, creatorTradingFeePercentage: 0, poolCreationFee: 0, enableFirstSwapWithMinFee: false,
    },
    migration: { migrationOption: 1, migrationFeeOption: 2, migrationFee: { feePercentage: 0, creatorFeePercentage: 0 } },
    liquidityDistribution: {
      partnerLiquidityPercentage: 0, partnerPermanentLockedLiquidityPercentage: 100,
      creatorLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: 0,
    },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: 1,
    percentageSupplyOnMigration: 25,
    migrationQuoteThreshold: 1,
  });

/** Before version 3 the SDK was built on web3.js. */
async function withWeb3() {
  const { Connection, Keypair, PublicKey } = await import("@solana/web3.js");
  const payer = new PublicKey(PAYER);
  const { partner } = new d.DynamicBondingCurveClient(new Connection(RPC, "confirmed"), "confirmed");
  const make = partner.createConfig2 ?? partner.createConfig;
  const tx = await make.call(partner, {
    ...curve(), payer, config: Keypair.generate().publicKey, feeClaimer: payer, leftoverReceiver: payer, quoteMint: new PublicKey(SOL),
  });
  return web3v1(tx.instructions);
}

/** Version 3 moved to Solana Kit. */
async function withKit() {
  const k = await import("@solana/kit");
  const payer = k.createNoopSigner(k.address(PAYER));
  const { partner } = new d.DynamicBondingCurveClient(k.createSolanaRpc(RPC));
  const { instructions } = await partner.createConfig2({
    ...curve(), payer, config: await k.generateKeyPairSigner(), feeClaimer: payer.address, leftoverReceiver: payer.address,
    quoteMint: k.address(SOL), transferFeeParameters: null,
  });
  return kit(k, instructions);
}

await probe(() => ("createDbcProgram" in d ? withWeb3() : withKit()));
