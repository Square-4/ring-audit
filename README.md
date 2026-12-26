<p><img src="docs/logo.svg" width="72" alt="RingAudit logo"></p>

# RingAudit

**Is it your code, or did Solana change?**

[Open the live page](https://square-4.github.io/ring-audit/) and paste your `package.json`. It shows which of your Solana packages devnet refuses today. No wallet, no key, and your file stays in your browser.

Programs on Solana get replaced, and code that worked yesterday stops. RingAudit has two public parts and one for your own computer:

| Part | What it does |
|---|---|
| **Version check** | Every day, tries new and old versions of popular Solana packages on devnet and shows which ones still work. Subscribe to alerts via [RSS (`docs/feed.xml`)](https://square-4.github.io/ring-audit/feed.xml). |
| **[Payment receipt](https://square-4.github.io/ring-audit/receipt.html)** | Proves one private payment made with [Helius Privacy Rings](https://github.com/helius-labs/privacy-rings). Anyone can check it against the chain. It holds no key. |
| **Inspector** | A page on your own computer that opens your private payments and makes receipts. |

Devnet only. No outside security audit yet. Not made by Helius, Solana or any of the projects it tests.

## How the version check works

`npm run tools-check` takes each package in [`src/tools/tools.ts`](src/tools/tools.ts), installs up to five of its releases (the newest, the two feature lines before it and the two majors before that, all from the last two years), and builds one common action with each. Devnet then **simulates** it: the network runs the transaction and says yes or no, but nothing is sent. The results go to [`docs/tools.json`](docs/tools.json).

It is easy to blame a package for our own mistake, so the rules are strict ([`src/tools/result.ts`](src/tools/result.ts), with tests):

- "Fails" needs a refusal by the package's own program on chain. A timeout, an install error or an empty test wallet is "could not test".
- If no version of a package has ever passed our test, a refusal does not count, because the test may be wrong. The one exception is a refusal that the project itself documents. The page then links to it.
- "Works" means one action was accepted. It does not mean that every feature works, or that mainnet behaves the same.

The daily job runs other people's packages, so it gets no secrets and cannot write to this repo. Install scripts are off. A second job saves the result.

To add a package, add one line to `tools.ts` and one test file to [`src/tools/probes`](src/tools/probes).

### Helius Privacy Rings, in more detail

On 24 December 2026 payments from this repo failed although the code had not changed. The devnet program had started to require a prover attestation, and `0.9.0-alpha` does not send one (`7091 MissingAttestation`). Helius had explained the reason on 15 December: proofs made on the user's device were turned off for security, so a server makes them now ([recording, 31:45](https://www.youtube.com/watch?v=JtmjoSgd1qU&t=1905s)). The proof system is planned to change again by the end of March 2027, so expect another break. This is about devnet: Helius's [notes for the mainnet v1.1 build](https://github.com/helius-labs/privacy-rings/pull/751) say mainnet still accepts proofs without an attestation. We have not tested mainnet.

`npm run version-check` installs each published version by itself, builds a deposit and a private payment, and **simulates** them. Nothing is sent. Only a refusal by the program counts as "fails". A timeout or a server error is "could not test". Results go to [`docs/status.json`](docs/status.json).

To run it every day on GitHub:

```sh
npm run canary:setup   # makes a separate throwaway devnet wallet
npm run daily:setup    # stores its seed and your Helius key as GitHub secrets
```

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
| `npm run tools-check [id]` | try the Solana packages on devnet; with an id, only that one |
| `npm run page` | rebuild the two pages' scripts |

The local page answers only this computer: requests with another `Host` or `Origin` get a 403.

## Devnet notes

- `sendAndConfirmTransactionFactory` hung on WebSocket confirmations in Node, so `src/lib/spr.ts` sends without confirming and polls over HTTP.
- Passing `owner` to `buildTransferTransaction` uses the in-circuit EdDSA rail, which failed on devnet with `0x1bab` (`CircuitFeatureDisabled`). Leaving it out works.
- Deposits are public, so any key can decode anyone's. The inspector counts one only if its fingerprint recomputes for your address.

Fonts: Schibsted Grotesk and Spline Sans Mono, both under the SIL Open Font License (see `docs/fonts`).
