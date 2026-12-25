// Tries several releases of each Solana tool against devnet and writes docs/tools.json.
// It installs other people's packages, so it never reads .env and gives the tests no secrets.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { programUpdate, rpcAt } from "./lib/program-date.ts";
import { advice, judge, mergeTools, releasesToTry, type Raw, type ToolResult, type ToolsStatus, type ToolVersion } from "./tools/result.ts";
import { TOOLS, type Tool } from "./tools/tools.ts";

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "docs", "tools.json");
const PROBES = path.join(ROOT, "src", "tools", "probes");
const RPC = "https://api.devnet.solana.com";
const AT_ONCE = Number(process.env.AT_ONCE ?? 4);
const INSTALL_MS = Number(process.env.INSTALL_MS ?? 180_000);
/** A fixed folder keeps finished installs for the next local run. */
const KEEP = process.env.TOOLS_DIR;

/** Only what a program needs to start. Keys and tokens from this shell stay here. */
const NEEDED = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "ComSpec", "PATHEXT", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA"];
const env = Object.fromEntries(NEEDED.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));

/** Some package lists are several megabytes, so a slow line gets time and a second chance. */
async function json(url: string): Promise<any> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i === 3) throw e;
    }
  }
}

async function install(dir: string): Promise<void> {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("start this with: npm run tools-check");
  const args = ["exec", "--yes", "--package=pnpm@10", "--", "pnpm", "install", "--ignore-scripts", "--ignore-workspace", "--prefer-offline", "--silent"];
  await run(process.execPath, [cli, ...args], { cwd: dir, env, timeout: INSTALL_MS });
}

async function tryOnce(dir: string, id: string): Promise<Raw | undefined> {
  try {
    const { stdout } = await run(process.execPath, [`${id}.mjs`], { cwd: dir, env, timeout: 60_000, maxBuffer: 4_000_000 });
    const line = stdout.split("\n").find((l) => l.startsWith("PROBE "));
    return line ? JSON.parse(line.slice(6)) : undefined;
  } catch (e) {
    const text = String((e as { stderr?: string }).stderr ?? "");
    const reason = /^\w*Error[^\n]*/m.exec(text)?.[0];
    return reason ? { ran: false, message: reason } : undefined;
  }
}

type Peers = Readonly<Record<string, string>> | undefined;

async function checkRelease(base: string, tool: Tool, r: { version: string; published: string }, peers: Peers): Promise<ToolVersion> {
  const dir = path.join(base, `${tool.id}-${r.version}`);
  const done = path.join(dir, "installed");
  if (!fs.existsSync(done)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ private: true, type: "module", dependencies: { ...peers, ...tool.needs, [tool.pkg]: r.version } }));
      await install(dir);
      fs.writeFileSync(done, "");
    } catch {
      return { ...r, state: "untested", detail: "the package did not install" };
    }
  }
  for (const f of ["base.mjs", `${tool.id}.mjs`]) fs.copyFileSync(path.join(PROBES, f), path.join(dir, f));
  const attempt = async () => judge(await tryOnce(dir, tool.id), tool.program, tool.confirmed);
  let verdict = await attempt();
  // The public server refuses calls when it is busy, so wait longer before each new try.
  for (const wait of [2_000, 10_000, 20_000]) {
    if (verdict.state === "works") break;
    await new Promise((r) => setTimeout(r, wait));
    verdict = await attempt();
  }
  return { ...r, ...verdict };
}

/** Runs jobs a few at a time and keeps their order. */
async function pool<T>(jobs: (() => Promise<T>)[], size: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]!();
      }
    }),
  );
  return out;
}

async function main(): Promise<void> {
  const only = process.argv.slice(2);
  const tools = TOOLS.filter((t) => !only.length || only.includes(t.id));
  const base = KEEP ?? fs.mkdtempSync(path.join(os.tmpdir(), "ring-audit-tools-"));
  const call = rpcAt(RPC);
  try {
    const plans = await pool(
      tools.map((tool) => async () => {
        const name = tool.pkg.replace("/", "%2f");
        const [pkg, downloads, program] = await Promise.all([
          json(`https://registry.npmjs.org/${name}`).catch((e) => void console.log(`${tool.name}: no version list (${e.message})`)),
          json(`https://api.npmjs.org/downloads/point/last-week/${tool.pkg}`).catch(() => undefined),
          programUpdate(call, tool.program),
        ]);
        return { tool, peers: (v: string) => pkg.versions[v]?.peerDependencies as Peers, releases: pkg ? releasesToTry(pkg.time, Date.now()) : [], weeklyDownloads: downloads?.downloads as number | undefined, programUpdatedAt: program.programUpdatedAt };
      }),
      3,
    );
    const versions = await pool(plans.flatMap((p) => p.releases.map((r) => () => checkRelease(base, p.tool, r, p.peers(r.version)))), AT_ONCE);
    let at = 0;
    const results = plans.map(({ tool, releases, weeklyDownloads, programUpdatedAt }): ToolResult => {
      const { needs: _needs, ...about } = tool;
      return {
        ...about,
        ...(programUpdatedAt ? { programUpdatedAt } : {}),
        ...(weeklyDownloads ? { weeklyDownloads } : {}),
        versions: versions.slice(at, (at += releases.length)),
      };
    });
    if (versions.every((v) => v.state === "untested")) throw new Error("nothing could be tested, so the last good result is kept");
    const prev = fs.existsSync(OUT) ? (JSON.parse(fs.readFileSync(OUT, "utf8")) as ToolsStatus) : undefined;
    const status = mergeTools(prev, new Date().toISOString(), results);
    for (const t of status.tools) {
      console.log(`${t.name}: ${advice(t).text}`);
      for (const v of t.versions) console.log(`  ${v.version}  ${v.state}${v.error ? ` (${v.error})` : v.detail ? ` (${v.detail})` : ""}`);
    }
    if (only.length) return void console.log("only some tools were tried, so nothing was written");
    fs.writeFileSync(OUT, `${JSON.stringify(status, null, 1)}\n`);
    console.log("wrote", path.relative(ROOT, OUT));
  } finally {
    if (!KEEP) fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
