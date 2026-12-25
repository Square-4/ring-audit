import type { Status } from "../lib/status.ts";
import type { ToolResult, ToolVersion } from "./result.ts";
import { versionToUse } from "../lib/recommend.ts";

/** Shows the deeper Privacy Rings check in the same shape as the other tools. */
export function ringsAsTool(st: Status): ToolResult {
  return {
    id: "helius",
    name: "Helius Privacy Rings",
    pkg: "@heliuslabs/spr",
    test: "Deposit and pay in private",
    program: st.program,
    ...(st.programUpdatedAt ? { programUpdatedAt: st.programUpdatedAt } : {}),
    versions: st.versions.map((v): ToolVersion => {
      const bad = [v.deposit, v.transfer].find((s) => s.state === "fails");
      const state = bad ? "fails" : versionToUse([v]) ? "works" : "untested";
      return { version: v.version, published: v.published, state, ...(bad ? { error: `${bad.code} ${bad.error}` } : {}) };
    }),
  };
}

const parts = (v: string) => /(\d+)\.(\d+)\.(\d+)(-[\w.]+)?/.exec(v)?.slice(1, 5);

/** The tested release that a package.json range most likely installs, or nothing if we did not test that line. */
export function testedVersion(range: string, versions: readonly ToolVersion[]): ToolVersion | undefined {
  const text = range.trim();
  if (text === "latest" || text === "*" || text === "") return versions[0];
  const want = parts(text);
  if (!want) return undefined;
  const exact = versions.find((v) => v.version === `${want[0]}.${want[1]}.${want[2]}${want[3] ?? ""}`);
  if (/^\d/.test(text)) return exact;
  if (!/^(\^|~|>=)/.test(text)) return undefined;
  if (text.startsWith(">=")) return versions[0];
  const wide = text.startsWith("^") && want[0] !== "0";
  const same = versions.filter((v) => {
    const p = parts(v.version)!;
    return p[0] === want[0] && (wide ? Number(p[1]) >= Number(want[1]) : p[1] === want[1]);
  });
  // Several early releases share a line only when they are pre-releases, and then the exact one is meant.
  return want[3] ? (exact ?? same[0]) : same[0];
}

export interface Finding {
  readonly pkg: string;
  readonly range: string;
  readonly tool: ToolResult;
  readonly tested?: ToolVersion;
  readonly use?: string;
}

/** Reads the text of a package.json. Throws with a plain sentence if it is not one. */
export function checkProject(text: string, tools: readonly ToolResult[]): Finding[] {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("This is not a complete package.json. Copy the whole file, from the first { to the last }.");
  }
  const wanted: Record<string, unknown> = { ...json?.devDependencies, ...json?.dependencies };
  return tools.flatMap((tool): Finding[] => {
    const range = wanted[tool.pkg];
    if (typeof range !== "string") return [];
    const tested = testedVersion(range, tool.versions);
    const use = tool.versions.find((v) => v.state === "works")?.version;
    return [{ pkg: tool.pkg, range, tool, ...(tested ? { tested } : {}), ...(use ? { use } : {}) }];
  });
}
