import { decodeReceipt, encodeReceipt, formatReceiptAmount, verifyReceipt, type Receipt, type ReceiptReport } from "../lib/receipt.ts";
import example from "./example.json" with { type: "json" };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = (tag: string, props: Record<string, string> = {}, ...kids: (Node | string)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-6)}`;
const date = (t: number | string) =>
  new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const SLIP: Record<ReceiptReport["verdict"], { tone: string; stamp: string; text: string }> = {
  paid: { tone: "good", stamp: "Paid", text: "This payment is real." },
  "paid-recipient-unconfirmed": { tone: "warn", stamp: "Ask recipient", text: "The payment is on chain, but the recipient’s key is not confirmed." },
  "not-proven": { tone: "bad", stamp: "Not proven", text: "Do not accept this receipt." },
  "could-not-check": { tone: "warn", stamp: "Not checked", text: "We could not finish the check. This says nothing about the payment." },
};
const SIGN = { pass: "✓", fail: "✕", warn: "!", unknown: "?" };

let run = 0;

function facts(rows: [string, Node | string][]): void {
  $("facts").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
}

function draw(rep: ReceiptReport): void {
  const s = SLIP[rep.verdict];
  const slip = $("slip");
  slip.dataset.tone = s.tone;
  slip.setAttribute("aria-busy", "false");
  $("when").textContent = rep.blockTime ? date(rep.blockTime * 1000) : "No date";
  $("amount").textContent = rep.amount;
  $("verdict").textContent = s.text;
  $("stamp").textContent = s.stamp;
  $("stamp").hidden = false;
  const tx = el("a", { href: `https://solscan.io/tx/${rep.receipt.signature}?cluster=devnet`, target: "_blank", rel: "noreferrer" }, short(rep.receipt.signature));
  facts([
    ["Paid to", el("span", { title: rep.receipt.to }, short(rep.receipt.to))],
    ...(rep.signedBy ? [["Signed by", el("span", { title: rep.signedBy }, short(rep.signedBy))] as [string, Node]] : []),
    ["Transaction", tx],
    ["Sender’s balance", el("span", { class: "sealed", style: "width:76px", role: "img", "aria-label": "sealed" })],
    ["Other payments", el("span", { class: "sealed", style: "width:112px", role: "img", "aria-label": "sealed" })],
  ]);
  $("checks").replaceChildren(
    ...rep.checks.map((c) =>
      el("li", {}, el("i", { class: "dot", "data-s": c.state, "aria-hidden": "true" }, SIGN[c.state]), el("div", {}, el("b", {}, c.name), el("span", {}, c.detail))),
    ),
  );
  slip.classList.remove("fresh");
  void slip.offsetWidth;
  slip.classList.add("fresh");
}

function drawProblem(message: string): void {
  const slip = $("slip");
  slip.dataset.tone = "bad";
  slip.setAttribute("aria-busy", "false");
  $("when").textContent = "Not a receipt";
  $("amount").textContent = "No amount";
  $("verdict").textContent = `${message[0]!.toUpperCase()}${message.slice(1)}. Ask the sender for the full link.`;
  $("stamp").hidden = true;
  $("facts").replaceChildren();
  $("checks").replaceChildren();
}

async function check(input: string | Receipt): Promise<void> {
  const mine = ++run;
  const go = $<HTMLButtonElement>("go");
  let receipt: Receipt;
  try {
    receipt = typeof input === "string" ? decodeReceipt(input) : input;
  } catch (e) {
    drawProblem(e instanceof Error ? e.message : String(e));
    return;
  }
  go.disabled = true;
  $("slip").setAttribute("aria-busy", "true");
  $("stamp").hidden = true;
  $("when").textContent = "Checking on devnet…";
  $("amount").textContent = formatReceiptAmount(receipt);
  $("verdict").textContent = "Asking Solana devnet about this payment…";
  $("checks").replaceChildren();
  try {
    const rep = await verifyReceipt(receipt);
    if (mine === run) draw(rep);
  } catch (e) {
    if (mine === run) drawProblem(e instanceof Error ? e.message : String(e));
  } finally {
    if (mine === run) go.disabled = false;
  }
}

const real = example as Receipt;
const code = $<HTMLInputElement>("code");
$("form").addEventListener("submit", (e) => { e.preventDefault(); void check(code.value.trim() || real); });
$("tryReal").addEventListener("click", () => { code.value = encodeReceipt(real); void check(real); });
$("tryFake").addEventListener("click", () => {
  const fake = { ...real, amount: "10000000000" };
  code.value = encodeReceipt(fake);
  void check(fake);
});
const fromLink = () => {
  if (!location.hash.startsWith("#r=")) return false;
  code.value = location.hash.slice(3);
  void check(location.hash);
  return true;
};
addEventListener("hashchange", fromLink);
if (!fromLink()) void check(real);
