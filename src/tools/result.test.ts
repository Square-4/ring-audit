import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { advice, judge, mergeTools, onlyProven, releasesToTry, type ToolResult, type ToolVersion } from "./result.ts";
import { TOOLS } from "./tools.ts";

const P = "Prog1111";
const v = (version: string, state: ToolVersion["state"], error?: string): ToolVersion => ({ version, published: "2026-01-01", state, ...(error ? { error } : {}) });
const tool = (...versions: ToolVersion[]): ToolResult => ({ id: "t", name: "T", pkg: "t", test: "x", program: P, versions });

test("only the tool's own program can make a version fail", () => {
  const err = { InstructionError: [0, { Custom: 6000 }] };
  assert.deepEqual(judge({ ran: true, err: null }, P), { state: "works" });
  assert.deepEqual(judge({ ran: true, err, logs: [`Program ${P} invoke [1]`, `Program ${P} failed: custom program error: 0x1770`] }, P), { state: "fails", error: "error 6000" });
  assert.equal(judge({ ran: true, err, logs: [`Program ${P} invoke [1]`, "Program Other failed: custom program error: 0x1", `Program ${P} failed: custom program error: 0x1`] }, P).state, "untested");
  assert.equal(judge({ ran: true, err: "AccountNotFound", logs: [] }, P).state, "untested");
  assert.equal(judge({ ran: false, message: "fetch failed" }, P).state, "untested");
  assert.equal(judge(undefined, P).state, "untested");
});

test("names an Anchor error", () => {
  const logs = ["Program log: AnchorError occurred. Error Code: InstructionFallbackNotFound. Error Number: 101. Error Message: x.", `Program ${P} failed: custom program error: 0x65`];
  assert.equal(judge({ ran: true, err: {}, logs }, P).error, "101 InstructionFallbackNotFound");
});

test("a test that never passed does not blame the tool", () => {
  assert.equal(onlyProven([v("2.0.0", "fails", "error 1")], false)[0]!.state, "untested");
  assert.equal(onlyProven([v("2.0.0", "fails", "error 1")], true)[0]!.state, "fails");
  assert.equal(onlyProven([v("2.0.0", "works"), v("1.0.0", "fails", "error 1")], false)[1]!.state, "fails");
});

test("a refusal that the project documents counts, and no other one", () => {
  const c = { code: 6068, name: "WithdrawalOnly", text: "", source: "" };
  const refused = (hex: string) => judge({ ran: true, err: {}, logs: [`Program ${P} failed: custom program error: ${hex}`] }, P, c);
  assert.equal(refused("0x17b4").error, "6068 WithdrawalOnly");
  assert.equal(onlyProven([{ ...v("1", "fails"), ...refused("0x17b4") }], false, c)[0]!.state, "fails");
  assert.equal(onlyProven([{ ...v("1", "fails"), ...refused("0x1") }], false, c)[0]!.state, "untested");
});

test("yesterday's pass makes today's total failure count", () => {
  const one = mergeTools(undefined, "2026-12-25T01:00:00Z", [tool(v("1.0.0", "works"))]);
  const two = mergeTools(one, "2026-12-26T01:00:00Z", [tool(v("1.0.0", "fails", "error 9"))]);
  assert.equal(two.tools[0]!.versions[0]!.state, "fails");
  assert.deepEqual(two.history.map((h) => h.date), ["2026-12-25", "2026-12-26"]);
});

test("tries the newest release and the lines before it", () => {
  const d = "2026-06-01";
  const time = { created: d, "3.2.1": d, "3.2.0": d, "3.1.1": d, "3.0.2": d, "2.0.0": d, "1.99.0": d, "1.98.0": d, "3.3.0-rc.1": d, "0.1.0": "2020-01-01" };
  assert.deepEqual(releasesToTry(time, Date.parse("2026-12-25")).map((r) => r.version), ["3.2.1", "3.1.1", "3.0.2", "2.0.0", "1.99.0"]);
});

test("gives one clear instruction", () => {
  assert.equal(advice(tool(v("2", "works"), v("1", "works"))).tone, "good");
  assert.equal(advice(tool(v("2", "works"), v("1", "fails", "e"))).text, "1 fails. Use 2");
  assert.equal(advice(tool(v("2", "fails", "e"), v("1", "works"))).text, "The newest version fails. Stay on 1");
  assert.equal(advice(tool(v("2", "untested"))).tone, "warn");
});

test("every tool has its own test file", () => {
  for (const t of TOOLS) assert.ok(fs.existsSync(path.join(import.meta.dirname, "probes", `${t.id}.mjs`)), t.id);
});
