// Stores the two values the daily check needs as GitHub secrets. Prints their names only.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getHeliusKey } from "./lib/spr.ts";

const dryRun = process.argv.includes("--dry-run");
const file = path.resolve(".keys", "canary-seed.json");
if (!fs.existsSync(file)) {
  console.error("No test wallet yet. Run this first: npm run canary:setup");
  process.exit(1);
}
const secrets = {
  HELIUS_API_KEY: getHeliusKey(),
  CANARY_SEED: (JSON.parse(fs.readFileSync(file, "utf8")) as { seedHex: string }).seedHex,
};

function gh(args: string[], input = ""): void {
  const res = spawnSync("gh", args, { input, stdio: ["pipe", "inherit", "inherit"] });
  if (res.status !== 0) {
    console.error(`This GitHub step did not work: gh ${args.join(" ")}`);
    process.exit(1);
  }
}

for (const [name, value] of Object.entries(secrets)) {
  if (dryRun) console.log(`${name}: ready`);
  else gh(["secret", "set", name], value);
}
if (!dryRun) {
  gh(["workflow", "run", "version-check.yml"]);
  console.log("Done. The first check is starting on GitHub. It then runs every day by itself.");
}
