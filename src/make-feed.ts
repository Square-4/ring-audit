import { readFile, writeFile } from "node:fs/promises";
import { renderRss, type FeedStatusData, type FeedToolsData } from "./lib/feed.ts";

const tools = JSON.parse(await readFile("docs/tools.json", "utf8")) as FeedToolsData;
const status = JSON.parse(await readFile("docs/status.json", "utf8")) as FeedStatusData;
const xml = renderRss(tools, status);
await writeFile("docs/feed.xml", xml, "utf8");
console.log(`docs/feed.xml written (${xml.length} bytes)`);
