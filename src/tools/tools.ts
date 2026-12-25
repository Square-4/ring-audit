/** A refusal that the project itself wrote down, so it cannot be a mistake in our test. */
export interface Confirmed {
  readonly code: number;
  readonly name: string;
  readonly text: string;
  readonly source: string;
}

/** The Solana tools the daily check covers. Each one has a test file with the same id in ./probes. */
export interface Tool {
  readonly id: string;
  readonly name: string;
  readonly pkg: string;
  /** What the test does, in plain words. */
  readonly test: string;
  /** The program on devnet that has to accept it. */
  readonly program: string;
  readonly confirmed?: Confirmed;
  /** Other packages the test needs next to the tool. */
  readonly needs?: Readonly<Record<string, string>>;
}

const WEB3_V1 = { "@solana/web3.js": "^1.98.0" };
const UMI = { ...WEB3_V1, "@metaplex-foundation/umi": "^1.0.0", "@metaplex-foundation/umi-bundle-defaults": "^1.0.0" };
const SYSTEM = "11111111111111111111111111111111";

export const TOOLS: readonly Tool[] = [
  { id: "kit", name: "Solana Kit", pkg: "@solana/kit", test: "Send SOL", program: SYSTEM },
  { id: "web3", name: "Solana web3.js", pkg: "@solana/web3.js", test: "Send SOL", program: SYSTEM },
  { id: "spl-token", name: "SPL Token", pkg: "@solana/spl-token", test: "Create a token and mint it", program: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", needs: WEB3_V1 },
  { id: "anchor", name: "Anchor", pkg: "@anchor-lang/core", test: "Read a program’s description from the chain and call it", program: "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN" },
  { id: "metaplex", name: "Metaplex Core", pkg: "@metaplex-foundation/mpl-core", test: "Create an NFT", program: "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d", needs: UMI },
  { id: "squads", name: "Squads", pkg: "@sqds/multisig", test: "Create a shared wallet", program: "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf", needs: WEB3_V1 },
  { id: "meteora", name: "Meteora launch curve", pkg: "@meteora-ag/dynamic-bonding-curve-sdk", test: "Set up a token launch", program: "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", needs: WEB3_V1 },
  { id: "orca", name: "Orca Whirlpools", pkg: "@orca-so/whirlpools", test: "Swap SOL for a test dollar", program: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc" },
  { id: "light", name: "Light Protocol", pkg: "@lightprotocol/stateless.js", test: "Compress SOL", program: "SySTEM1eSU2p4BGQfQpimFEWWSC1XDFeun3Nqzz3rT7", needs: WEB3_V1,
    confirmed: {
      code: 6068, name: "WithdrawalOnly",
      text: "Light replaced its programs on 18 December 2026. People can take SOL out, but no longer put it in, with any version. Light says mainnet runs the same code.",
      source: "https://github.com/Lightprotocol/light-protocol/pull/2398",
    } },
  { id: "magicblock", name: "MagicBlock", pkg: "@magicblock-labs/ephemeral-rollups-sdk", test: "Top up a fast-lane balance", program: "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh", needs: WEB3_V1 },
];
