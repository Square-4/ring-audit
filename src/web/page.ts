import { decodeReceipt, encodeReceipt, formatReceiptAmount, verifyReceipt, type Receipt, type ReceiptReport } from "../lib/receipt.ts";
import { versionToUse } from "../lib/recommend.ts";
import type { Status, StepResult, VersionResult } from "../lib/status.ts";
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

function step(s: StepResult, better: string | undefined): Node {
  const box = el("div");
  const label = { works: "Works", fails: "Fails", untested: "Could not test" }[s.state];
  const mark = { works: "pass", fails: "fail", untested: "unknown" } as const;
  box.append(el("span", { class: "state" }, el("i", { class: "dot", "data-s": mark[s.state], "aria-hidden": "true" }, SIGN[mark[s.state]]), label));
  if (s.state === "fails") {
    const why =
      s.error === "MissingAttestation"
        ? "The network now wants signed proof of which prover was used. This version does not send it."
        : "The network refuses what this version sends.";
    box.append(el("p", {}, el("code", {}, `${s.code} ${s.error}`), ` ${why}${better ? ` Move to ${better}.` : ""}`));
  }
  return box;
}

function row(v: VersionResult, st: Status): Node {
  const better = versionToUse(st.versions)?.version;
  const days = st.history.filter((h) => h.results[v.version]).slice(-30);
  const bars = el("div", { class: "days", role: "img", "aria-label": `${days.length} day(s) checked, ${days.filter((d) => d.results[v.version]![1] === "works").length} working` });
  for (const d of days) bars.append(el("i", { "data-s": d.results[v.version]![1], title: `${d.date}: ${d.results[v.version]![1]}` }));
  return el("tr", {},
    el("th", { scope: "row" }, v.version, el("small", {}, `Released ${new Date(v.published).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`)),
    el("td", {}, step(v.deposit, better)), el("td", {}, step(v.transfer, better)), el("td", {}, bars));
}

async function versions(): Promise<void> {
  try {
    const res = await fetch("status.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    const st = (await res.json()) as Status;
    $("netWhen").textContent = st.programUpdatedAt ? date(st.programUpdatedAt) : "Date not known";
    $("checkedWhen").textContent = date(st.checkedAt);
    const hours = (Date.now() - Date.parse(st.checkedAt)) / 3_600_000;
    if (hours > 48) {
      $("stale").hidden = false;
      $("stale").textContent = `This result is ${Math.floor(hours / 24)} days old. The network may have changed since.`;
    }
    const use = versionToUse(st.versions);
    $("answer").replaceChildren(
      ...(use
        ? [el("strong", {}, `Use ${use.version}`), el("span", {}, "It could deposit and pay at the last check."), el("code", {}, `npm install @heliuslabs/spr@${use.version}`)]
        : [el("strong", {}, "No version is confirmed"), el("span", {}, "None of them could both deposit and pay at the last check. The table shows what happened.")]),
    );
    $("answer").dataset.tone = use ? "good" : "warn";
    $("rows").replaceChildren(...st.versions.map((v) => row(v, st)));
  } catch {
    $("netWhen").textContent = $("checkedWhen").textContent = "Not available";
    $("answer").replaceChildren(el("span", {}, "The latest answer is not available."));
    $("rows").replaceChildren(el("tr", {}, el("td", { colspan: "4" }, "Could not load the latest check. Reload the page to try again.")));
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
void versions();
