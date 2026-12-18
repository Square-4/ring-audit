# ring-audit

Inspect and verify Helius Solana Privacy Rings (`@heliuslabs/spr`) transactions using only a `ViewingKey`.

Privacy Rings encrypt UTXO balances and amounts on-chain, which means Solscan shows nothing readable for a shielded transfer. To prove a payment to someone else without sharing `SigningKey` or `NullifierKey`, this tool takes a 32-byte `ViewingKey` and 99-byte `ShieldedAddress`, fetches matching slots from Photon, decrypts them locally, and checks the recomputed Poseidon `Utxo` commitment against the on-chain commitment.

For transactions authored by the viewing key itself (`viewingKey.transactionViewingKey(firstNullifier)`), it also decrypts outbound slots via `decryptSlotEphemeral` so change outputs aren't counted twice.

```text
$ npm run audit -- .keys/latest-bundle.json
label: wallet-b
scanned: 1 | matched: 1
inflows: 0.05 SOL | outflows: 0.00 SOL | net: 0.05 SOL
hashes_ok: true
  54kzXQn8... slot=532357495 authored=false delta=0.05
    slot[1] receipt 0.05 SOL match=true
```

## Setup

Needs Node 22.12+ (tested on Node 26) and a Helius key from `dashboard.helius.dev`.

```sh
npm install
cp .env.example .env
```

Put `HELIUS_API_KEY=...` in `.env`, then:

```sh
npm test
npm run check
npm run demo
npm run audit -- .keys/latest-bundle.json
npm start
```

`npm start` opens a small inspector at `http://127.0.0.1:3456`.

## Devnet notes

`sendAndConfirmTransactionFactory` hung waiting on WebSocket confirmations in Node here, so `src/lib/spr.ts` submits with `sendTransactionWithoutConfirmingFactory` and polls `client.confirmTransaction()` over HTTP.

Passing `owner` to `buildTransferTransaction` switches to the in-circuit EdDSA rail and failed simulation on Devnet with `0x1bab` (`CircuitFeatureDisabled`). Leaving `owner` out uses the Ed25519 tx-signed circuit instead.
