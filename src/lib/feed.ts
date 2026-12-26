// Generates an RSS 2.0 feed of devnet failures and version changes from tools.json and status.json.

export interface FeedToolVersion {
  version: string;
  published?: string;
  state: string;
  error?: string;
}

export interface FeedTool {
  id: string;
  name: string;
  pkg: string;
  confirmed?: { code?: number; name?: string; text?: string; source?: string };
  versions: FeedToolVersion[];
}

export interface FeedToolsData {
  checkedAt: string;
  tools: FeedTool[];
  history?: Array<{ date: string; results: Record<string, Record<string, string>> }>;
}

export interface FeedRingVersion {
  version: string;
  deposit?: { state: string; code?: number; error?: string };
  transfer?: { state: string; code?: number; error?: string };
}

export interface FeedStatusData {
  checkedAt: string;
  versions: FeedRingVersion[];
  history?: Array<{ date: string; results: Record<string, string[]> }>;
}

export interface FeedItem {
  guid: string;
  title: string;
  link: string;
  pubDate: string;
  description: string;
}

const SITE = "https://square-4.github.io/ring-audit/";

function xmlEsc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function rfc822(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date(0).toUTCString() : d.toUTCString();
}

export function buildFeedItems(tools: FeedToolsData, status: FeedStatusData): FeedItem[] {
  const items: FeedItem[] = [];
  const toolsDate = tools.checkedAt.slice(0, 10);
  const statusDate = status.checkedAt.slice(0, 10);

  // 1. Changes between works and fails. A day without a clear answer is skipped, so it is never news.
  const last = new Map<string, string>();
  for (const { date, results } of [...(tools.history ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const [id, versions] of Object.entries(results)) {
      const tool = tools.tools.find((t) => t.id === id);
      const label = tool ? `${tool.name} (${tool.pkg})` : id;
      for (const [ver, state] of Object.entries(versions)) {
        if (state !== "works" && state !== "fails") continue;
        const before = last.get(`${id} ${ver}`);
        last.set(`${id} ${ver}`, state);
        if (!before || before === state) continue;
        items.push({
          guid: `ringaudit-change-${id}-${ver}-${before}-${state}-${date}`,
          title: `${label} ${ver} ${state === "fails" ? "stopped working" : "works again"} on devnet`,
          link: `${SITE}#tool-${id}`,
          pubDate: rfc822(`${date}T00:00:00.000Z`),
          description: `On ${date}, ${label} ${ver} changed from ${before} to ${state} on Solana devnet.`,
        });
      }
    }
  }

  // 2. Currently failing tools in tools.json.
  for (const tool of tools.tools) {
    const failing = tool.versions.filter((v) => v.state === "fails");
    if (!failing.length) continue;
    const list = failing.map((v) => (v.error ? `${v.version} (${v.error})` : v.version)).join(", ");
    const reason = tool.confirmed?.text ? ` ${tool.confirmed.text}` : "";
    // The data comes from a job that runs outside code, so only GitHub links are passed on.
    const source = tool.confirmed?.source ?? "";
    const link = source.startsWith("https://github.com/") ? source : `${SITE}#tool-${tool.id}`;
    items.push({
      guid: `ringaudit-fail-${tool.id}-${failing.map((v) => `${v.version}:${v.error ?? ""}`).join("|")}`,
      title: `${tool.name}: ${failing.length === tool.versions.length ? "all tested versions fail" : `${failing.length} version(s) fail`} on devnet`,
      link,
      pubDate: rfc822(tools.checkedAt),
      description: `${tool.pkg} failed on Solana devnet: ${list}.${reason}`,
    });
  }

  // 3. Currently failing Helius Privacy Rings versions in status.json.
  const badRings = status.versions.filter((v) => v.deposit?.state === "fails" || v.transfer?.state === "fails");
  const goodRing = status.versions.find((v) => v.deposit?.state === "works" && v.transfer?.state === "works");
  for (const v of badRings) {
    const parts: string[] = [];
    if (v.deposit?.state === "fails") parts.push(`deposit error ${v.deposit.code ?? ""} ${v.deposit.error ?? ""}`.trim());
    if (v.transfer?.state === "fails") parts.push(`payment error ${v.transfer.code ?? ""} ${v.transfer.error ?? ""}`.trim());
    const fix = goodRing ? ` Use ${goodRing.version} on devnet.` : "";
    items.push({
      guid: `ringaudit-spr-fail-${v.version}-${parts.join("|")}`,
      title: `Helius Privacy Rings ${v.version} fails on devnet`,
      link: `${SITE}#rings`,
      pubDate: rfc822(status.checkedAt),
      description: `@heliuslabs/spr ${v.version}: ${parts.join("; ")}.${fix}`,
    });
  }

  // 4. Daily heartbeat summary so subscribers can confirm the feed is alive.
  const toolVersions = tools.tools.reduce((n, t) => n + t.versions.length, 0);
  const totalTools = tools.tools.length + 1;
  const totalVersions = toolVersions + status.versions.length;
  const failingCount =
    tools.tools.reduce((n, t) => n + t.versions.filter((v) => v.state === "fails").length, 0) + badRings.length;
  const latest = tools.checkedAt >= status.checkedAt ? tools.checkedAt : status.checkedAt;
  items.push({
    guid: `ringaudit-check-${toolsDate}-${statusDate}-${failingCount}`,
    title: `Daily check (${toolsDate}): ${totalTools} tools, ${totalVersions} versions, ${failingCount} failing`,
    link: SITE,
    pubDate: rfc822(latest),
    description: `Simulated on Solana devnet. ${failingCount} tested version(s) currently refused by their program. Check your package.json at ${SITE}`,
  });

  return items;
}

export function renderRss(tools: FeedToolsData, status: FeedStatusData): string {
  const latest = tools.checkedAt >= status.checkedAt ? tools.checkedAt : status.checkedAt;
  const items = buildFeedItems(tools, status)
    .map(
      (it) => `    <item>
      <title>${xmlEsc(it.title)}</title>
      <link>${xmlEsc(it.link)}</link>
      <guid isPermaLink="false">${xmlEsc(it.guid)}</guid>
      <pubDate>${xmlEsc(it.pubDate)}</pubDate>
      <description>${xmlEsc(it.description)}</description>
    </item>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>RingAudit: Solana devnet compatibility alerts</title>
    <link>${xmlEsc(SITE)}</link>
    <description>Daily devnet simulation checks for popular Solana packages and Helius Privacy Rings.</description>
    <language>en</language>
    <lastBuildDate>${xmlEsc(rfc822(latest))}</lastBuildDate>
    <atom:link href="${xmlEsc(SITE)}feed.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;
}
