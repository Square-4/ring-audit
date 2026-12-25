// Shared by every probe. A probe builds one transaction with its tool, then the network runs it as a
// simulation. Nothing is sent and no key is used: signatures are switched off in the simulation.
export const RPC = process.env.PROBE_RPC || "https://api.devnet.solana.com";
/** A devnet address that holds a little test SOL. Only its address is needed. */
export const PAYER = "FLjPC5D3Pm4mfvyAPPGjPc8aYMHvp3uSFP9GtNtzjDBc";
/** Any valid blockhash shape. The simulation puts a fresh one in. */
export const BLOCKHASH = "11111111111111111111111111111111";

export async function call(method, params) {
  let last;
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500 * i));
    try {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await res.json();
      if (body.error) throw Object.assign(new Error(body.error.message), { answered: res.status === 200 });
      return body.result;
    } catch (e) {
      last = e;
      if (e.answered) break;
    }
  }
  throw last;
}

function report(value) {
  process.stdout.write(`PROBE ${JSON.stringify(value)}\n`, () => process.exit(0));
}

/** `build` returns the finished transaction as base64 or bytes. */
export async function probe(build) {
  try {
    const wire = await build();
    const tx = typeof wire === "string" ? wire : Buffer.from(wire).toString("base64");
    const { value } = await call("simulateTransaction", [
      tx,
      { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" },
    ]);
    report({ ran: true, err: value.err ?? null, logs: (value.logs ?? []).slice(-60) });
  } catch (e) {
    report({ ran: false, message: String(e?.message ?? e).slice(0, 300) });
  }
}

/** For tools that hand back web3.js v1 instructions. */
export async function web3v1(instructions) {
  const { PublicKey, Transaction } = await import("@solana/web3.js");
  const tx = new Transaction({ feePayer: new PublicKey(PAYER), recentBlockhash: BLOCKHASH }).add(...instructions);
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
}

/** For tools that hand back Solana Kit instructions. */
export async function kit(k, instructions) {
  const message = k.pipe(
    k.createTransactionMessage({ version: 0 }),
    (m) => k.setTransactionMessageFeePayer(k.address(PAYER), m),
    (m) => k.setTransactionMessageLifetimeUsingBlockhash({ blockhash: k.blockhash(BLOCKHASH), lastValidBlockHeight: 0n }, m),
    (m) => k.appendTransactionMessageInstructions(instructions, m),
  );
  return k.getBase64EncodedWireTransaction(k.compileTransaction(message));
}
