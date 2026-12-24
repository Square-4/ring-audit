import assert from "node:assert/strict";
import test from "node:test";
import { isLocalRequest } from "./local-only.ts";
import { versionToUse } from "./recommend.ts";
import { classify, mergeStatus, versionsToCheck, type Status, type StepState, type VersionResult } from "./status.ts";

test("only a chain answer counts as broken", () => {
  assert.deepEqual(classify({ ran: true, err: null }), { state: "works" });
  assert.deepEqual(classify({ ran: true, err: { InstructionError: [0, { Custom: 7091 }] } }), {
    state: "fails", code: 7091, error: "MissingAttestation",
  });
  assert.equal(classify({ ran: false, message: "fetch failed" }).state, "untested");
  assert.equal(classify({ ran: true, err: "AccountNotFound" }).state, "untested");
  assert.equal(classify({ ran: true, err: { InstructionError: [0, { Custom: 1 }] } }).state, "untested");
  assert.equal(classify(undefined).state, "untested");
});

test("history keeps one entry per day", () => {
  const next = (checkedAt: string): Omit<Status, "history"> => ({
    checkedAt, program: "p", versions: [{ version: "1.0.0", published: "", deposit: { state: "works" }, transfer: { state: "fails" } }],
  });
  let s = mergeStatus(undefined, next("2026-12-24T01:00:00Z"));
  s = mergeStatus(s, next("2026-12-24T09:00:00Z"));
  s = mergeStatus(s, next("2026-12-25T01:00:00Z"));
  assert.deepEqual(s.history.map((h) => h.date), ["2026-12-24", "2026-12-25"]);
  assert.deepEqual(s.history[0]!.results["1.0.0"], ["works", "fails"]);
});

test("recommends only a version that can deposit and pay", () => {
  const v = (version: string, deposit: StepState, transfer: StepState): VersionResult => ({
    version, published: "", deposit: { state: deposit }, transfer: { state: transfer },
  });
  assert.equal(versionToUse([v("3", "works", "untested"), v("2", "works", "works"), v("1", "works", "works")])?.version, "2");
  assert.equal(versionToUse([v("3", "works", "fails"), v("2", "fails", "works")]), undefined);
  assert.equal(versionToUse([]), undefined);
});

test("picks the newest real releases", () => {
  const time = { created: "2026-01-01", modified: "2026-01-09", "0.0.0-stage": "2026-01-08", "0.9.0": "2026-01-02", "0.10.0": "2026-01-03" };
  assert.deepEqual(versionsToCheck(time).map((v) => v.version), ["0.10.0", "0.9.0"]);
});

test("other websites cannot use the local page", () => {
  const host = "127.0.0.1:3456";
  assert.equal(isLocalRequest({ host }, 3456), true);
  assert.equal(isLocalRequest({ host, origin: `http://${host}` }, 3456), true);
  assert.equal(isLocalRequest({ host, origin: "https://evil.example" }, 3456), false);
  assert.equal(isLocalRequest({ host, origin: "null" }, 3456), false);
  assert.equal(isLocalRequest({ host: "evil.example:3456" }, 3456), false);
  assert.equal(isLocalRequest({}, 3456), false);
});
