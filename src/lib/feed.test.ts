import assert from "node:assert/strict";
import test from "node:test";
import { buildFeedItems, renderRss } from "./feed.ts";

const baseTools = {
  checkedAt: "2026-12-25T17:39:47.443Z",
  tools: [
    {
      id: "kit",
      name: "Solana Kit",
      pkg: "@solana/kit",
      versions: [{ version: "8.7.0", state: "works" }],
    },
    {
      id: "light",
      name: "Light Protocol",
      pkg: "@lightprotocol/stateless.js",
      confirmed: {
        code: 6068,
        name: "WithdrawalOnly",
        text: "Light replaced its programs.",
        source: "https://github.com/Lightprotocol/light-protocol/pull/2398",
      },
      versions: [
        { version: "0.23.3", state: "fails", error: "6068 WithdrawalOnly" },
        { version: "0.22.0", state: "fails", error: "6068 WithdrawalOnly" },
      ],
    },
  ],
  history: [
    { date: "2026-12-24", results: { kit: { "8.7.0": "works" } } },
    { date: "2026-12-25", results: { kit: { "8.7.0": "fails" } } },
  ],
};

const baseStatus = {
  checkedAt: "2026-12-25T17:38:47.513Z",
  versions: [
    { version: "0.10.1-alpha", deposit: { state: "works" }, transfer: { state: "works" } },
    {
      version: "0.9.0-alpha",
      deposit: { state: "works" },
      transfer: { state: "fails", code: 7091, error: "MissingAttestation" },
    },
  ],
};

test("lists transitions, failing tools, failing Privacy Rings, and summary", () => {
  const items = buildFeedItems(baseTools, baseStatus);
  assert.equal(items.length, 4);
  assert.match(items[0].title, /Solana Kit.*8\.7\.0 stopped working/);
  assert.match(items[1].title, /Light Protocol: all tested versions fail/);
  assert.equal(items[1].link, "https://github.com/Lightprotocol/light-protocol/pull/2398");
  assert.match(items[2].title, /Helius Privacy Rings 0\.9\.0-alpha fails/);
  assert.match(items[2].description, /Use 0\.10\.1-alpha on devnet/);
  assert.match(items[3].title, /3 tools, 5 versions, 3 failing/);
});

test("guids are deterministic across renders", () => {
  const a = buildFeedItems(baseTools, baseStatus).map((i) => i.guid);
  const b = buildFeedItems(baseTools, baseStatus).map((i) => i.guid);
  assert.deepEqual(a, b);
});

test("escapes XML special characters in titles and descriptions", () => {
  const xml = renderRss(
    {
      checkedAt: "2026-12-25T00:00:00.000Z",
      tools: [
        {
          id: "x",
          name: 'A & B <Tool>',
          pkg: "@org/pkg",
          versions: [{ version: "1.0.0", state: "fails", error: 'bad "err" \'x\'' }],
        },
      ],
    },
    { checkedAt: "2026-12-25T00:00:00.000Z", versions: [] },
  );
  assert.match(xml, /A &amp; B &lt;Tool&gt;/);
  assert.match(xml, /bad &quot;err&quot; &apos;x&apos;/);
  assert.match(xml, /<rss version="2\.0"/);
  assert.match(xml, /<\/rss>\s*$/);
});

const days = (...states: string[]) =>
  buildFeedItems(
    { ...baseTools, tools: [baseTools.tools[0]!], history: states.map((s, i) => ({ date: `2026-12-0${i + 1}`, results: { kit: { "8.7.0": s } } })) },
    { checkedAt: baseStatus.checkedAt, versions: [] },
  ).filter((i) => i.guid.startsWith("ringaudit-change-")).map((i) => i.title);

test("a day that could not be tested is not reported as a change", () => {
  assert.deepEqual(days("works", "untested", "works"), []);
});

test("a break is still reported after a day that could not be tested", () => {
  assert.deepEqual(days("works", "untested", "fails", "works"), [
    "Solana Kit (@solana/kit) 8.7.0 stopped working on devnet",
    "Solana Kit (@solana/kit) 8.7.0 works again on devnet",
  ]);
});

test("a link that is not on GitHub is not passed on", () => {
  const t = { ...baseTools.tools[1]!, confirmed: { source: "javascript:alert(1)" } };
  const [item] = buildFeedItems({ ...baseTools, tools: [t], history: [] }, { checkedAt: baseStatus.checkedAt, versions: [] });
  assert.equal(item!.link, "https://square-4.github.io/ring-audit/#tool-light");
});
