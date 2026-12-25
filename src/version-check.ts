import "dotenv/config";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { SHIELDED_POOL_PROGRAM_ID } from "@heliuslabs/spr";
import { classify, mergeStatus, versionsToCheck, type Status, type StepResult, type VersionResult } from "./lib/status.ts";
import { programUpdate, rpcAt } from "./lib/program-date.ts";
import { getHeliusKey } from "./lib/spr.ts";

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "docs", "status.json");

async function npm(args: string[], cwd: string): Promise<void> {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("start this with: npm run version-check");
  await run(process.execPath, [cli, ...args], { cwd, timeout: 180_000 });
}

async function probe(dir: string, mode: "deposit" | "transfer"): Promise<StepResult> {
  let last: StepResult = { state: "untested", detail: "the check did not finish" };
  for (let i = 0; i < 2; i++) {
    try {
      const { stdout } = await run(process.execPath, [path.join(dir, "src", "probe.ts"), mode], {
        cwd: ROOT,
        timeout: 90_000,
      });
      const line = stdout.split("\n").find((l) => l.startsWith("PROBE "));
      last = classify(line ? JSON.parse(line.slice(6)) : undefined);
    } catch {
      // timed out: stays untested
    }
    if (last.state === "works") return last;
  }
  return last;
}

async function checkVersion(base: string, v: { version: string; published: string }): Promise<VersionResult> {
  const dir = path.join(base, v.version);
  try {
    fs.mkdirSync(path.join(dir, "src", "lib"), { recursive: true });
    for (const f of ["src/probe.ts", "src/lib/spr.ts"]) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
    const { dependencies } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        type: "module",
        private: true,
        dependencies: { ...dependencies, "@heliuslabs/spr": v.version },
      }),
    );
    await npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], dir);
  } catch {
    const failed: StepResult = { state: "untested", detail: "the package did not install" };
    return { ...v, deposit: failed, transfer: failed };
  }
  const [deposit, transfer] = await Promise.all([probe(dir, "deposit"), probe(dir, "transfer")]);
  return { ...v, deposit, transfer };
}

async function main(): Promise<void> {
  getHeliusKey();
  const res = await fetch("https://registry.npmjs.org/@heliuslabs%2fspr", { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`npm registry answered ${res.status}`);
  const targets = versionsToCheck(((await res.json()) as { time: Record<string, string> }).time);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ring-audit-"));
  try {
    const [versions, program] = await Promise.all([
      Promise.all(targets.map((t) => checkVersion(base, t))),
      programUpdate(rpcAt(`https://devnet.helius-rpc.com/?api-key=${getHeliusKey()}`), SHIELDED_POOL_PROGRAM_ID),
    ]);
    const seen = versions.flatMap((v) => [v.deposit, v.transfer]);
    for (const v of versions) {
      const show = (s: StepResult) => (s.error ? `${s.state} (${s.code} ${s.error})` : s.detail ? `${s.state} (${s.detail})` : s.state);
      console.log(`${v.version}  deposit: ${show(v.deposit)}  payment: ${show(v.transfer)}`);
    }
    if (seen.every((s) => s.state === "untested")) {
      throw new Error("nothing could be tested, so the last good result is kept");
    }
    const prev = fs.existsSync(OUT) ? (JSON.parse(fs.readFileSync(OUT, "utf8")) as Status) : undefined;
    const status = mergeStatus(prev, {
      checkedAt: new Date().toISOString(),
      program: SHIELDED_POOL_PROGRAM_ID,
      ...program,
      versions,
    });
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, `${JSON.stringify(status, null, 2)}\n`);
    console.log("wrote", path.relative(ROOT, OUT));
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
