import assert from "node:assert/strict";
import test from "node:test";
import type { StepState } from "../lib/status.ts";
import { checkProject, ringsAsTool, testedVersion } from "./my-project.ts";
import type { ToolResult, ToolVersion } from "./result.ts";

const v = (version: string, state: StepState = "works"): ToolVersion => ({ version, published: "", state });
const kit = [v("8.7.0"), v("8.6.0"), v("8.5.0"), v("7.1.1", "fails"), v("6.10.0")];

test("finds the release a range installs", () => {
  const got = (r: string, list = kit) => testedVersion(r, list)?.version;
  assert.equal(got("8.6.0"), "8.6.0");
  assert.equal(got("8.6.1"), undefined);
  assert.equal(got("^8.6.0"), "8.7.0");
  assert.equal(got("^7.0.0"), "7.1.1");
  assert.equal(got("~8.5.0"), "8.5.0");
  assert.equal(got("^5.0.0"), undefined);
  assert.equal(got("latest"), "8.7.0");
  assert.equal(got("workspace:*"), undefined);
  assert.equal(got("npm:other@8.7.0"), undefined);
  const rings = [v("0.10.1-alpha"), v("0.10.0-alpha"), v("0.9.0-alpha", "fails")];
  assert.equal(got("^0.9.0-alpha", rings), "0.9.0-alpha");
  assert.equal(got("0.10.0-alpha", rings), "0.10.0-alpha");
  assert.equal(got("^0.10.0-alpha", rings), "0.10.0-alpha");
});

test("checks a whole package.json", () => {
  const tools: ToolResult[] = [{ id: "kit", name: "Kit", pkg: "@solana/kit", test: "", program: "p", versions: kit }];
  const [one] = checkProject(JSON.stringify({ dependencies: { "@solana/kit": "^7.0.0", react: "19" } }), tools);
  assert.equal(one!.tested!.state, "fails");
  assert.equal(one!.use, "8.7.0");
  assert.deepEqual(checkProject("{}", tools), []);
  assert.deepEqual(checkProject("null", tools), []);
  assert.throws(() => checkProject('{ "dependencies": {', tools), /not a complete package.json/);
});

test("Privacy Rings needs both the deposit and the payment", () => {
  const st = { checkedAt: "", program: "p", history: [], versions: [
    { version: "3", published: "", deposit: { state: "works" as const }, transfer: { state: "works" as const } },
    { version: "2", published: "", deposit: { state: "works" as const }, transfer: { state: "untested" as const } },
    { version: "1", published: "", deposit: { state: "works" as const }, transfer: { state: "fails" as const, code: 7091, error: "MissingAttestation" } },
  ] };
  assert.deepEqual(ringsAsTool(st).versions.map((x) => x.state), ["works", "untested", "fails"]);
  assert.equal(ringsAsTool(st).versions[2]!.error, "7091 MissingAttestation");
});
