import * as d from "@meteora-ag/dynamic-bonding-curve-sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PAYER, RPC, probe, web3v1 } from "./base.mjs";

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

await probe(async () => {
  const payer = new PublicKey(PAYER);
  const client = new d.DynamicBondingCurveClient(new Connection(RPC, "confirmed"), "confirmed");
  const make = client.partner.createConfig2 ?? client.partner.createConfig;
  const tx = await make.call(client.partner, {
    ...curve(), payer, config: Keypair.generate().publicKey, feeClaimer: payer, leftoverReceiver: payer,
    quoteMint: new PublicKey("So11111111111111111111111111111111111111112"),
  });
  return web3v1(tx.instructions);
});
