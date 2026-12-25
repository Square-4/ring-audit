import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { SprClient } from "@heliuslabs/spr/client";
import {
  connectDevnet,
  depositSol,
  formatPoolError,
  loadWallet,
  timed,
  transferPrivateSol,
  walletSummary,
  type DevnetWallet,
  type TimingLog,
} from "./lib/spr.ts";
import { isLocalRequest } from "./lib/local-only.ts";
import { createReceipt } from "./lib/make-receipt.ts";
import { encodeReceipt } from "./lib/receipt.ts";
import {
  inspectViewingBundle,
  resultToCsv,
  type InspectResult,
  type ViewingBundle,
} from "./lib/auditor.ts";

const PORT = Number(process.env.PORT ?? "3456");
const HTML_PATH = path.resolve("public", "index.html");
const PAGE_URL = process.env.RECEIPT_PAGE ?? "https://square-4.github.io/ring-audit/receipt.html";
const STATIC: Record<string, [string, string]> = {
  "/logo.svg": ["docs/logo.svg", "image/svg+xml; charset=utf-8"],
  "/mark.svg": ["docs/mark.svg", "image/svg+xml; charset=utf-8"],
  "/base.css": ["docs/base.css", "text/css; charset=utf-8"],
  "/fonts/schibsted-grotesk-latin-wght-normal.woff2": ["docs/fonts/schibsted-grotesk-latin-wght-normal.woff2", "font/woff2"],
  "/fonts/spline-sans-mono-latin-wght-normal.woff2": ["docs/fonts/spline-sans-mono-latin-wght-normal.woff2", "font/woff2"],
};
const KEYS_DIR = path.resolve(".keys");
const RUN_PATH = path.join(KEYS_DIR, "latest-run.json");
const BUNDLE_PATH = path.join(KEYS_DIR, "latest-bundle.json");
const CSV_PATH = path.join(KEYS_DIR, "latest-audit.csv");

interface State {
  client: SprClient;
  a: DevnetWallet;
  b: DevnetWallet;
  defaultBundle?: ViewingBundle;
  defaultResult?: InspectResult;
  timings: TimingLog[];
  depositSig?: string;
  transferSig?: string;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let len = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    len += buf.length;
    if (len > 1_000_000) throw new Error("request too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function toBundle(w: DevnetWallet, sigs: readonly string[]): ViewingBundle {
  return {
    label: w.name,
    shieldedAddressHex: w.shieldedAddressHex,
    viewingKeyHex: w.viewingKeyHex,
    ...(sigs.length > 0 ? { signatures: [...sigs] } : {}),
  };
}

function loadCachedTimings(): { timings: TimingLog[]; depositSig?: string; transferSig?: string } {
  if (!fs.existsSync(RUN_PATH)) return { timings: [] };
  try {
    return JSON.parse(fs.readFileSync(RUN_PATH, "utf8")) as {
      timings: TimingLog[];
      depositSig?: string;
      transferSig?: string;
    };
  } catch {
    return { timings: [] };
  }
}

function saveRun(st: State, bundle: ViewingBundle, result: InspectResult): void {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  fs.writeFileSync(BUNDLE_PATH, JSON.stringify(bundle, null, 2));
  fs.writeFileSync(
    RUN_PATH,
    JSON.stringify(
      {
        depositSig: st.depositSig ?? "",
        transferSig: st.transferSig ?? "",
        timings: st.timings,
        result,
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(CSV_PATH, resultToCsv(result));
}

async function loadState(st: State, refresh = false) {
  const logs: TimingLog[] = [];
  const snapA = await walletSummary(st.client, st.a, logs);
  const snapB = await walletSummary(st.client, st.b, logs);

  const bundleB =
    !refresh && st.defaultBundle
      ? st.defaultBundle
      : toBundle(st.b, st.transferSig ? [st.transferSig] : snapB.signatures);
  const bundleA = toBundle(st.a, snapA.signatures);

  const result =
    !refresh && st.defaultResult ? st.defaultResult : await inspectViewingBundle(st.client, bundleB);

  st.defaultBundle = bundleB;
  st.defaultResult = result;

  return {
    wallets: {
      a: {
        name: st.a.name,
        address: st.a.address,
        publicSol: Number(snapA.publicLamports) / 1e9,
        shieldedSol: Number(snapA.shieldedLamports) / 1e9,
        bundle: bundleA,
      },
      b: {
        name: st.b.name,
        address: st.b.address,
        publicSol: Number(snapB.publicLamports) / 1e9,
        shieldedSol: Number(snapB.shieldedLamports) / 1e9,
        bundle: bundleB,
      },
    },
    result,
    timings: st.timings.length > 0 ? st.timings : [...logs, ...result.timings],
  };
}

function isBadInput(msg: string): boolean {
  return (
    msg.includes("expected ") ||
    msg.includes("does not match") ||
    msg.includes("JSON") ||
    msg.includes("Unexpected") ||
    msg.includes("keypair") ||
    msg.includes("LENGTH")
  );
}

async function main(): Promise<void> {
  const client = await connectDevnet();
  const a = await loadWallet("main", "devnet-seed.json");
  const b = await loadWallet("recv", "recipient-seed.json");
  const prev = loadCachedTimings();

  const st: State = {
    client,
    a,
    b,
    timings: prev.timings ?? [],
    ...(prev.depositSig ? { depositSig: prev.depositSig } : {}),
    ...(prev.transferSig ? { transferSig: prev.transferSig } : {}),
  };

  const server = http.createServer(async (req, res) => {
    if (!isLocalRequest(req.headers, PORT)) {
      sendJson(res, 403, { error: "this page only answers this computer" });
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(fs.readFileSync(HTML_PATH, "utf8"));
        return;
      }

      const asset = req.method === "GET" ? STATIC[url.pathname] : undefined;
      if (asset) {
        res.writeHead(200, { "content-type": asset[1] });
        res.end(fs.readFileSync(path.resolve(asset[0])));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/receipt") {
        const body = await readBody(req);
        const raw = (body.bundle ?? {}) as Partial<ViewingBundle>;
        const output = Number(body.output);
        if (
          typeof raw.viewingKeyHex !== "string" ||
          typeof raw.shieldedAddressHex !== "string" ||
          typeof body.signature !== "string" ||
          !Number.isInteger(output) ||
          output < 0
        ) {
          sendJson(res, 400, { error: "viewingKeyHex, shieldedAddressHex, signature and output are required" });
          return;
        }
        const bundle = { shieldedAddressHex: raw.shieldedAddressHex, viewingKeyHex: raw.viewingKeyHex };
        const recipient = typeof body.recipient === "string" ? body.recipient : undefined;
        const receipt = await createReceipt(st.client, bundle, body.signature, output, recipient);
        sendJson(res, 200, { receipt, link: `${PAGE_URL}#r=${encodeReceipt(receipt)}` });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/state") {
        sendJson(res, 200, await loadState(st, url.searchParams.get("refresh") === "1"));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/attest") {
        const logs: TimingLog[] = [];
        await timed(logs, "tee.attestProver", () => st.client.attestProver());
        await timed(logs, "tee.checkProvingKeys", () => st.client.checkProverProvingKeys());
        st.timings = [...logs, ...st.timings].slice(0, 30);
        sendJson(res, 200, { timings: logs });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/shield") {
        const body = await readBody(req);
        const sol = Number(body.amountSol ?? 0.05);
        if (!Number.isFinite(sol) || sol <= 0 || sol > 0.5) {
          sendJson(res, 400, { error: "amountSol must be between 0.001 and 0.5" });
          return;
        }
        const logs: TimingLog[] = [];
        const dep = await depositSol(st.client, st.a, BigInt(Math.round(sol * 1e9)), logs);
        st.depositSig = dep.signature;
        st.timings = [...logs, ...st.timings].slice(0, 30);
        const payload = await loadState(st, true);
        saveRun(st, payload.wallets.b.bundle, payload.result);
        sendJson(res, 200, { signature: dep.signature, ...payload });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/transfer") {
        const body = await readBody(req);
        const sol = Number(body.amountSol ?? 0.01);
        if (!Number.isFinite(sol) || sol <= 0 || sol > 0.5) {
          sendJson(res, 400, { error: "amountSol must be between 0.001 and 0.5" });
          return;
        }
        const logs: TimingLog[] = [];
        const tx = await transferPrivateSol(
          st.client,
          st.a,
          st.b.shieldedAddressHex,
          BigInt(Math.round(sol * 1e9)),
          logs,
        );
        st.transferSig = tx.signature;
        const bundle = toBundle(st.b, [tx.signature]);
        const resAudit = await inspectViewingBundle(st.client, bundle);
        st.defaultBundle = bundle;
        st.defaultResult = resAudit;
        st.timings = [...logs, ...resAudit.timings, ...st.timings].slice(0, 30);
        const payload = await loadState(st, false);
        saveRun(st, bundle, resAudit);
        sendJson(res, 200, { signature: tx.signature, ...payload });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/audit") {
        const body = await readBody(req);
        const raw = (body.bundle ?? body) as Partial<ViewingBundle>;
        if (!raw || typeof raw.viewingKeyHex !== "string" || typeof raw.shieldedAddressHex !== "string") {
          sendJson(res, 400, { error: "viewingKeyHex and shieldedAddressHex are required" });
          return;
        }
        const bundle: ViewingBundle = {
          ...(typeof raw.label === "string" ? { label: raw.label } : {}),
          shieldedAddressHex: raw.shieldedAddressHex,
          viewingKeyHex: raw.viewingKeyHex,
          ...(Array.isArray(raw.signatures) ? { signatures: raw.signatures.map(String) } : {}),
        };
        try {
          const result = await inspectViewingBundle(st.client, bundle);
          st.timings = [...result.timings, ...st.timings].slice(0, 30);
          sendJson(res, 200, { result });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sendJson(res, isBadInput(msg) ? 400 : 500, { error: msg });
        }
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/audit/csv") {
        const payload = await loadState(st, false);
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="ring-audit.csv"',
        });
        res.end(resultToCsv(payload.result));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/audit/json") {
        const payload = await loadState(st, false);
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": 'attachment; filename="ring-audit.json"',
        });
        res.end(JSON.stringify(payload.result, null, 2));
        return;
      }

      sendJson(res, 404, { error: "not found" });
    } catch (err) {
      const msg = formatPoolError(err);
      sendJson(res, isBadInput(msg) ? 400 : 500, { error: msg });
    }
  });

  server.listen(PORT, "127.0.0.1", () => {
    console.log(`listening on http://127.0.0.1:${PORT}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
