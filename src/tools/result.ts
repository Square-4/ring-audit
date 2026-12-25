import type { StepState } from "../lib/status.ts";
import type { Confirmed } from "./tools.ts";

export interface ToolVersion {
  readonly version: string;
  readonly published: string;
  readonly state: StepState;
  readonly error?: string;
  readonly detail?: string;
}
export interface ToolResult {
  readonly id: string;
  readonly name: string;
  readonly pkg: string;
  readonly test: string;
  readonly program: string;
  /** When the program this tool talks to was last replaced on devnet. */
  readonly programUpdatedAt?: string;
  readonly weeklyDownloads?: number;
  readonly confirmed?: Confirmed;
  readonly versions: readonly ToolVersion[];
}
export interface ToolsStatus {
  readonly checkedAt: string;
  readonly tools: readonly ToolResult[];
  /** One entry per day: tool id -> version -> state. */
  readonly history: readonly { readonly date: string; readonly results: Record<string, Record<string, StepState>> }[];
}
export interface Raw {
  readonly ran?: boolean;
  readonly err?: unknown;
  readonly logs?: readonly string[];
  readonly message?: string;
}
type Verdict = Pick<ToolVersion, "state" | "error" | "detail">;

/** The program that refused first. Outer programs report the same failure again after it. */
function refusedBy(logs: readonly string[]): { program: string; reason: string } | undefined {
  for (const line of logs) {
    const m = /^Program (\w+) failed: (.*)$/.exec(line);
    if (m) return { program: m[1]!, reason: m[2]! };
  }
  return undefined;
}

const named = (c: Confirmed) => `${c.code} ${c.name}`;

function errorName(logs: readonly string[], reason: string, confirmed?: Confirmed): string {
  const all = logs.join("\n");
  const anchor = /Error Code: (\w+)\. Error Number: (\d+)/.exec(all);
  if (anchor) return `${anchor[2]} ${anchor[1]}`;
  const hex = /custom program error: (0x[0-9a-f]+)/i.exec(reason);
  if (!hex) return reason.slice(0, 120);
  const code = Number(hex[1]);
  return code === confirmed?.code ? named(confirmed) : `error ${code}`;
}

/** "fails" needs a refusal by the tool's own program. Everything else says nothing about the tool. */
export function judge(raw: Raw | undefined, program: string, confirmed?: Confirmed): Verdict {
  if (!raw) return { state: "untested", detail: "the check did not finish" };
  if (!raw.ran) return { state: "untested", detail: raw.message?.slice(0, 200) ?? "the check did not finish" };
  if (raw.err === null || raw.err === undefined) return { state: "works" };
  const logs = raw.logs ?? [];
  const no = refusedBy(logs);
  if (no?.program !== program) return { state: "untested", detail: JSON.stringify(raw.err).slice(0, 200) };
  return { state: "fails", error: errorName(logs, no.reason, confirmed) };
}

/**
 * A refusal counts only if the same test passed for another version of the same tool, today or
 * before, or if the project itself documents that refusal. Otherwise the mistake may be in our
 * test, so we do not blame the tool.
 */
export function onlyProven(versions: readonly ToolVersion[], passedBefore: boolean, confirmed?: Confirmed): ToolVersion[] {
  if (passedBefore || versions.some((v) => v.state === "works")) return [...versions];
  return versions.map((v) =>
    v.state === "fails" && !(confirmed && v.error === named(confirmed))
      ? { version: v.version, published: v.published, state: "untested", detail: `No version passed this test, so the test itself may be wrong (${v.error})` }
      : v,
  );
}

const DAYS_KEPT = 120;

export function mergeTools(prev: ToolsStatus | undefined, checkedAt: string, tools: readonly ToolResult[]): ToolsStatus {
  const passed = (id: string) => (prev?.history ?? []).some((h) => Object.values(h.results[id] ?? {}).includes("works"));
  const proven = tools.map((t) => ({ ...t, versions: onlyProven(t.versions, passed(t.id), t.confirmed) }));
  const date = checkedAt.slice(0, 10);
  const results = Object.fromEntries(proven.map((t) => [t.id, Object.fromEntries(t.versions.map((v) => [v.version, v.state]))]));
  const history = [...(prev?.history ?? []).filter((h) => h.date !== date), { date, results }]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-DAYS_KEPT);
  return { checkedAt, tools: proven, history };
}

const TWO_YEARS = 2 * 365 * 24 * 3600 * 1000;

/** The newest release, the last release of the two feature lines before it and of the two majors before it. */
export function releasesToTry(time: Readonly<Record<string, string>>, now: number): { version: string; published: string }[] {
  const all = Object.entries(time)
    .filter(([v, d]) => /^\d+\.\d+\.\d+$/.test(v) && now - Date.parse(d) < TWO_YEARS)
    .map(([version, published]) => ({ version, published, n: version.split(".").map(Number) as [number, number, number] }))
    .sort((a, b) => b.n[0] - a.n[0] || b.n[1] - a.n[1] || b.n[2] - a.n[2]);
  const newest = all[0];
  if (!newest) return [];
  const minors = [...new Set(all.filter((r) => r.n[0] === newest.n[0]).map((r) => r.n[1]))].slice(1, 3);
  const majors = [...new Set(all.map((r) => r.n[0]))].slice(1, 3);
  return [
    newest,
    ...minors.map((m) => all.find((r) => r.n[0] === newest.n[0] && r.n[1] === m)!),
    ...majors.map((m) => all.find((r) => r.n[0] === m)!),
  ].map(({ version, published }) => ({ version, published }));
}

/** One line for each tool: what should a builder do today? */
export function advice(t: ToolResult): { tone: "good" | "warn" | "bad"; text: string; use?: string } {
  const newest = t.versions[0];
  const good = t.versions.find((v) => v.state === "works");
  const broken = t.versions.filter((v) => v.state === "fails");
  if (!newest || !good) {
    return broken.length ? { tone: "bad", text: "No version works now" } : { tone: "warn", text: "Could not test today" };
  }
  if (newest.state === "fails") return { tone: "bad", text: `The newest version fails. Stay on ${good.version}`, use: good.version };
  if (broken.length) return { tone: "warn", text: `${broken.map((v) => v.version).join(" and ")} ${broken.length === 1 ? "fails" : "fail"}. Use ${good.version}`, use: good.version };
  if (newest.state === "untested") return { tone: "warn", text: `Newest not tested. ${good.version} works`, use: good.version };
  return { tone: "good", text: "Works", use: good.version };
}
