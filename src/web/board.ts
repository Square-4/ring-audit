import type { Status } from "../lib/status.ts";
import { checkProject, ringsAsTool, type Finding } from "../tools/my-project.ts";
import { advice, type ToolResult, type ToolsStatus, type ToolVersion } from "../tools/result.ts";

// Receipts used to live on this page, so links that people already have must keep working.
if (location.hash.startsWith("#r=")) location.replace(`receipt.html${location.hash}`);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = (tag: string, props: Record<string, string> = {}, ...kids: (Node | string)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const day = (t: string) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const SIGN = { works: "✓", fails: "✕", untested: "?" };
const SHAPE = { works: "pass", fails: "fail", untested: "unknown" };
const WORD = { works: "Works", fails: "Fails", untested: "Could not test" };
const dot = (s: ToolVersion["state"]) => el("i", { class: "dot", "data-s": SHAPE[s], "aria-hidden": "true" }, SIGN[s]);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Day = ToolsStatus["history"][number];
let tools: ToolResult[] = [];
let checkedAt = "";

function slip(name: string, when: string, big: string, tone: string, line: string, rows: Node[]): void {
  $("slipName").textContent = name;
  $("when").textContent = when;
  $("amount").textContent = big;
  $("verdict").textContent = line;
  $("slip").dataset.tone = tone;
  $("checks").replaceChildren(...rows);
}
const line = (s: ToolVersion["state"], title: string, text: string) => el("li", {}, dot(s), el("div", {}, el("b", {}, title), el("span", {}, text)));

function today(): void {
  const seen = tools.filter((t) => t.versions[0] && t.versions[0].state !== "untested");
  const good = seen.filter((t) => t.versions[0]!.state === "works");
  const old = tools.flatMap((t) => t.versions.slice(1).filter((v) => v.state === "fails").map((v) => ({ t, v })));
  const moved = tools.filter((t) => t.programUpdatedAt).sort((a, b) => b.programUpdatedAt!.localeCompare(a.programUpdatedAt!))[0];
  const bad = seen.filter((t) => t.versions[0]!.state === "fails");
  const missed = tools.length - seen.length;
  slip(
    "Daily check", day(checkedAt), `${good.length} of ${seen.length}`, bad.length ? "bad" : "good",
    bad.length ? `newest versions work. ${bad.map((t) => t.name).join(", ")} ${bad.length === 1 ? "does" : "do"} not.` : `newest versions work on devnet.${missed ? ` ${missed} could not be tested.` : ""}`,
    [
      ...bad.map((t) => line("fails", `${t.name} ${t.versions[0]!.version}`, `The network refuses it: ${t.versions[0]!.error}`)),
      ...old.filter(({ t }) => !bad.includes(t)).slice(0, 4).map(({ t, v }) => line("fails", `${t.name} ${v.version}`, `The network refuses it: ${v.error}`)),
      ...(moved ? [el("li", {}, el("i", { class: "dot", "data-s": "warn", "aria-hidden": "true" }, "!"), el("div", {}, el("b", {}, "Latest change on the network"), el("span", {}, `${moved.name}, ${day(moved.programUpdatedAt!)}`)))] : []),
    ],
  );
}

function answer(found: Finding[]): void {
  if (!found.length) {
    slip("Your project", day(checkedAt), "None", "warn", "We do not test any package in this file yet.", []);
    return;
  }
  const bad = found.filter((f) => f.tested?.state === "fails");
  const rows = [...found].sort((a, b) => Number(b.tested?.state === "fails") - Number(a.tested?.state === "fails")).map((f) => {
    const s = f.tested?.state ?? "untested";
    const text =
      s === "fails" ? `The network refuses ${f.tested!.version}: ${f.tested!.error}. ${f.use ? `Move to ${f.use}.` : "No version works now."}`
      : s === "works" ? `${f.tested!.version} works.`
      : f.tested ? `We could not test ${f.tested.version} today.`
      : `We did not try ${f.range}.${f.use ? ` ${f.use} works.` : ""}`;
    return line(s, f.pkg, text);
  });
  const fine = found.filter((f) => f.tested?.state === "works").length;
  if (bad.length) slip("Your project", day(checkedAt), `${bad.length} ${bad.length === 1 ? "fails" : "fail"}`, "bad", "The network changed. Your code may be fine.", rows);
  else if (fine === found.length) slip("Your project", day(checkedAt), "All work", "good", `The network accepts ${fine === 1 ? "the package" : `all ${fine} packages`} we test. If it still fails, look at your code first.`, rows);
  else slip("Your project", day(checkedAt), `${fine} of ${found.length}`, "warn", "work. We have no clear answer for the rest.", rows);
}

function bars(t: ToolResult, version: string, days: readonly Day[]): Node {
  const seen = days.filter((d) => d.results[t.id]?.[version]).slice(-30);
  const box = el("div", { class: "days", role: "img", "aria-label": `${plural(seen.length, "day")} checked, ${seen.filter((d) => d.results[t.id]![version] === "works").length} working` });
  for (const d of seen) box.append(el("i", { "data-s": d.results[t.id]![version]!, title: `${d.date}: ${WORD[d.results[t.id]![version]!]}` }));
  return box;
}

function row(t: ToolResult, days: readonly Day[]): Node {
  const a = advice(t);
  const shape = { good: "works", warn: "untested", bad: "fails" } as const;
  const mark = a.tone === "warn" && t.versions.some((v) => v.state === "fails") ? el("i", { class: "dot", "data-s": "warn", "aria-hidden": "true" }, "!") : dot(shape[a.tone]);
  const box = el("details", { id: `tool-${t.id}` },
    el("summary", {},
      el("div", { class: "who" }, el("b", {}, t.name), el("code", {}, t.pkg)),
      el("div", { class: "state" }, mark, a.text),
      el("div", { class: "moved" }, t.programUpdatedAt ? `Program changed ${day(t.programUpdatedAt)}` : "Built into Solana")),
    el("div", { class: "more" },
      el("p", {}, `Test: ${t.test[0]!.toLowerCase()}${t.test.slice(1)}.`, ...(t.weeklyDownloads ? [` ${t.weeklyDownloads.toLocaleString("en-GB")} downloads last week, robots included.`] : [])),
      ...(t.confirmed?.source.startsWith("https://github.com/") ? [el("p", {}, `${t.confirmed.text} `, el("a", { href: t.confirmed.source }, "Read it from the project"))] : []),
      el("ul", {}, ...t.versions.map((v) =>
        el("li", {}, el("code", {}, v.version), el("span", { class: "state" }, dot(v.state), WORD[v.state]),
          el("span", { class: "note" }, v.state === "fails" ? v.error ?? "" : v.state === "untested" ? v.detail ?? "" : `Released ${day(v.published)}`), bars(t, v.version, days)))),
      ...(a.use ? [el("p", {}, el("code", {}, `npm install ${t.pkg}@${a.use}`))] : [])));
  return box;
}

async function load(): Promise<void> {
  const get = async (f: string) => {
    const res = await fetch(f, { cache: "no-cache" });
    if (!res.ok) throw new Error(f);
    return res.json();
  };
  try {
    const [all, rings] = (await Promise.all([get("tools.json"), get("status.json")])) as [ToolsStatus, Status];
    const helius = ringsAsTool(rings);
    const rank = { bad: 0, warn: 1, good: 2 };
    tools = [helius, ...all.tools].sort((a, b) => rank[advice(a).tone] - rank[advice(b).tone] || (b.weeklyDownloads ?? 0) - (a.weeklyDownloads ?? 0));
    checkedAt = all.checkedAt < rings.checkedAt ? all.checkedAt : rings.checkedAt;
    const ringDays = rings.history.map((h) => ({ date: h.date, results: { helius: Object.fromEntries(Object.entries(h.results).map(([v, s]) => [v, s.includes("fails") ? "fails" : s.includes("untested") ? "untested" : "works"])) } })) as Day[];
    $("board").replaceChildren(...tools.map((t) => row(t, t.id === "helius" ? ringDays : all.history)));
    const hours = (Date.now() - Date.parse(checkedAt)) / 3_600_000;
    if (hours > 48) {
      $("stale").hidden = false;
      $("stale").textContent = `This result is ${Math.floor(hours / 24)} days old. The network may have changed since.`;
    }
    today();
    openLinked();
  } catch {
    slip("Daily check", "Not available", "No result", "warn", "Could not load the latest check. Reload the page to try again.", []);
    $("board").replaceChildren(el("p", { class: "loading" }, "Could not load the latest check. Reload the page to try again."));
  }
}

/** Links to one tool, like #tool-kit, open its row. #versions is the older link to the Privacy Rings check. */
function openLinked(): void {
  const id = location.hash === "#versions" ? "tool-helius" : location.hash.slice(1);
  const box = id.startsWith("tool-") ? document.getElementById(id) : null;
  if (!(box instanceof HTMLDetailsElement)) return;
  box.open = true;
  box.scrollIntoView({ block: "center" });
}
addEventListener("hashchange", openLinked);

const code = $<HTMLTextAreaElement>("code");
function check(): void {
  if (!tools.length) return;
  if (!code.value.trim()) return today();
  try {
    answer(checkProject(code.value, tools));
  } catch (e) {
    slip("Your project", "Not checked", "Not readable", "warn", e instanceof Error ? e.message : String(e), []);
  }
}
$("form").addEventListener("submit", (e) => { e.preventDefault(); check(); });
$("tryExample").addEventListener("click", () => {
  code.value = JSON.stringify({ dependencies: { "@heliuslabs/spr": "^0.9.0-alpha", "@solana/kit": "^8.0.0", "@solana/spl-token": "^0.4.0" } }, null, 2);
  check();
});
void load();
