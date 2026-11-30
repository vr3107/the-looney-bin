// Builds data/yc-boards.json: Y Combinator companies that are hiring in the U.S. or remotely,
// with the public job board (Ashby, Greenhouse or Lever) where they post their openings.
//
// The company list comes from yc-oss (https://github.com/yc-oss/api), an open daily copy of
// YC's public company directory. ycombinator.com itself is not read: its terms don't allow
// automated collection. Openings are read from each company's own job board, whose public
// APIs are meant for this.
//
// Run: node scripts/build-yc-boards.mjs   (Node 18+, needs internet access)

import { writeFile } from "node:fs/promises";

const SOURCE = "https://yc-oss.github.io/api/companies/hiring.json";
const US = ["United States of America", "Remote", "Fully Remote", "America / Canada"];
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

async function json(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// Board slugs to try: the YC slug, the website's name and the company name. Short, generic
// slugs ("tab") only count when they are the company's own domain name, and a Greenhouse
// board must carry the company's name, so another company's board isn't picked up.
async function findBoard(c) {
  let host = "";
  try {
    host = new URL(c.website).hostname.replace(/^www\./, "");
  } catch {}
  const stem = host.split(".")[0],
    nameN = norm(c.name),
    cands = [...new Set([c.slug.replace(/-\d+$/, "").replace(/-/g, ""), stem, nameN].filter((s) => s && s.length >= 3))];
  for (const s of cands) {
    const a = await json(`https://api.ashbyhq.com/posting-api/job-board/${s}`);
    if (a?.jobs?.length && (s.length >= 5 || s === stem)) return ["ashby", s];
    const g = await json(`https://boards-api.greenhouse.io/v1/boards/${s}`);
    if (g?.name && (norm(g.name).includes(nameN.slice(0, 6)) || nameN.includes(norm(g.name).slice(0, 6)))) {
      const gj = await json(`https://boards-api.greenhouse.io/v1/boards/${s}/jobs`);
      if (gj?.jobs?.length) return ["greenhouse", s];
    }
    const l = await json(`https://api.lever.co/v0/postings/${s}?mode=json&limit=1`);
    if (Array.isArray(l) && l.length && (s.length >= 5 || s === stem)) return ["lever", s];
  }
  return null;
}

const batch = (b) => String(b || "").replace(/^(Winter|Summer|Spring|Fall) (\d{4})$/, (m, season, y) => season[0] + y.slice(2));

const all = await json(SOURCE);
if (!Array.isArray(all)) throw new Error("Couldn't read the YC company list");
const companies = all.filter((c) => c.status === "Active" && (c.regions || []).some((r) => US.includes(r)));
const found = [];
let i = 0;
await Promise.all(
  Array.from({ length: 16 }, async () => {
    while (i < companies.length) {
      const c = companies[i++];
      const b = await findBoard(c);
      if (b) found.push([c.name, c.slug, batch(c.batch), ...b]);
    }
  }),
);
// Two YC companies resolving to the same board ("Atlas", "Atlas"): it can't be told whose it is.
const uses = {};
for (const f of found) uses[`${f[3]}:${f[4]}`] = (uses[`${f[3]}:${f[4]}`] || 0) + 1;
const unique = found.filter((f) => uses[`${f[3]}:${f[4]}`] === 1).map((f) => (f[2] === "Unspecified" ? [f[0], f[1], "", f[3], f[4]] : f));
unique.sort((a, b) => a[0].localeCompare(b[0]));
await writeFile(
  new URL("../data/yc-boards.json", import.meta.url),
  JSON.stringify({ updated: new Date().toISOString().slice(0, 10), source: "yc-oss/api (YC company directory) + each company's public job board", fields: ["name", "ycSlug", "batch", "ats", "boardSlug"], companies: unique }) + "\n",
);
console.log(`${unique.length} of ${companies.length} hiring YC companies have a public job board`);
