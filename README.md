<p><img src="docs/logo.svg" width="72" alt="RingAudit logo"></p>

# RingAudit

**Prove one payment. Keep the rest sealed.**

[Open the live page](https://square-4.github.io/ring-audit/) to check a real receipt, or a fake one. No wallet and no key needed.

![A RingAudit receipt for 0.01 SOL marked Paid](docs/share.png)

[Helius Solana Privacy Rings](https://github.com/helius-labs/privacy-rings) hide who was paid and how much. That is good until you must prove a payment. The usual way is to hand over your viewing key, which opens every payment you ever made or received. RingAudit has three parts:

| Part | What it does |
|---|---|
| **Receipt** | Opens one payment. Anyone can check it against the chain. It holds no key. |
| **Version check** | Tries each version of `@heliuslabs/spr` on devnet and shows which ones still work. |
| **Inspector** | A page on your own computer that opens your payments and makes receipts. |

Devnet only. No outside security audit yet. Not made by Helius or Solana.

## How a receipt works

The chain stores a fingerprint (a Poseidon commitment) of each private payment. It is made from the amount, token, recipient and a random number called the blinding. A receipt holds those values for one payment. The checker:

1. gets the transaction from Solana devnet and confirms it succeeded;
2. recomputes the fingerprint and looks for it among the outputs the pool program accepted;
3. compares the recipient's key with the one they published in the on-chain registry.

The payer and the recipient can each make the receipt, and both get the same one. The receipt sits after the `#` in the link, and browsers do not send that part to the website.

### What was tried against it

Each of these is a test in [`src/lib/receipt.test.ts`](src/lib/receipt.test.ts) or [`src/lib/auditor.test.ts`](src/lib/auditor.test.ts):

- changing the amount, token, recipient, tree, key or blinding;
- hiding a fake fingerprint in a message or in the ciphertext, where a plain byte search would find it;
- sending the same bytes to a different program;
- locking the money to a key the recipient never published;
- pointing to a failed or missing transaction;
- counting someone else's public deposit as your own (a real bug in the first version).

A server problem is reported as "not checked", never as a bad receipt.

### What a receipt does not prove

What the payment was for, who the payer is in real life, or that the money is still unspent. The same receipt can be shown twice, so compare transaction signatures. If the recipient never published a key, the page says so instead of saying "Paid". Devnet may delete old transactions, and then a receipt can no longer be checked.

## Version check

On 24 December 2026 payments from this repo failed although the code had not changed. The devnet program had started to require a prover attestation, and `0.9.0-alpha` does not send one (`7091 MissingAttestation`). Helius had explained the reason on 15 December: proofs made on the user's device were turned off for security, so a server makes them now ([recording, 31:45](https://www.youtube.com/watch?v=JtmjoSgd1qU&t=1905s)). The proof system is planned to change again by the end of March 2027, so expect another break. This is about devnet: Helius's [notes for the mainnet v1.1 build](https://github.com/helius-labs/privacy-rings/pull/751) say mainnet still accepts proofs without an attestation. We have not tested mainnet.

The page starts with one answer, the newest version that can both deposit and pay, and then shows the evidence for each version.

`npm run version-check` installs each published version by itself, builds a deposit and a private payment, and **simulates** them. Nothing is sent. Only a refusal by the program counts as "fails". A timeout or a server error is "could not test". Results go to [`docs/status.json`](docs/status.json).

To run it every day on GitHub:

```sh
npm run canary:setup   # makes a separate throwaway devnet wallet
npm run daily:setup    # stores its seed and your Helius key as GitHub secrets
```

## Setup

Needs Node 22.18+ (tested on Node 26) and a Helius key from `dashboard.helius.dev`.

```sh
npm install
cp .env.example .env   # then put your key in it
npm test
npm start              # http://127.0.0.1:3456
```

| Command | Does |
|---|---|
| `npm run receipt -- <bundle.json> <signature> [recipient]` | make a receipt |
| `npm run verify -- <link or code>` | check a receipt |
| `npm run audit -- <bundle.json>` | open all payments of one viewing key |
| `npm run check` | test the devnet connection |
| `npm run demo` | deposit and pay on devnet |
| `npm run page` | rebuild `docs/page.js` |

The local page answers only this computer: requests with another `Host` or `Origin` get a 403.

## Devnet notes

- `sendAndConfirmTransactionFactory` hung on WebSocket confirmations in Node, so `src/lib/spr.ts` sends without confirming and polls over HTTP.
- Passing `owner` to `buildTransferTransaction` uses the in-circuit EdDSA rail, which failed on devnet with `0x1bab` (`CircuitFeatureDisabled`). Leaving it out works.
- Deposits are public, so any key can decode anyone's. The inspector counts one only if its fingerprint recomputes for your address.

Fonts: Schibsted Grotesk and Spline Sans Mono, both under the SIL Open Font License (see `docs/fonts`).
