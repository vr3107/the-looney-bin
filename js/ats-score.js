// ATS match score: how well a resume's text covers a job's requirements.
// Weighted toward what the job actually needs: hard skills 45, job keywords 15, job title 15,
// years of experience 15, education 5, resume format 5. Parts the posting doesn't ask about
// (no years, no degree) hand their weight to skills, so they are never free points.
// Strict on evidence: a skill shown in work experience or projects counts fully; one only in
// the summary, the skills list or elsewhere counts for less; missing must-haves cost extra.
// Used everywhere a match % is shown, and before/after tailoring.
const ATS_WEIGHTS = { skills: 45, keywords: 15, title: 15, experience: 15, education: 5, format: 5 };
// How much a skill counts, by where the resume shows it.
const ATS_STRENGTH = { experience: 1, summary: 0.8, skills: 0.6, other: 0.5 };
const ATS_SKILLS = (
  "python|sql|r|java|javascript|typescript|go|scala|rust|c++|c#|.net|kotlin|swift|php|ruby|bash|shell scripting|" +
  "pandas|numpy|scikit-learn|pytorch|tensorflow|keras|xgboost|lightgbm|hugging face|transformers|langchain|llamaindex|langgraph|openai|llm|rag|vector databases|pinecone|faiss|chroma|weaviate|embeddings|prompt engineering|fine-tuning|nlp|computer vision|deep learning|machine learning|statistics|statistical modeling|a/b testing|experimentation|forecasting|time series|recommendation systems|reinforcement learning|generative ai|mlops|feature engineering|model deployment|model monitoring|data science|data analysis|predictive modeling|" +
  "spark|pyspark|hadoop|kafka|airflow|dbt|databricks|snowflake|bigquery|redshift|synapse|etl|elt|data pipelines|data modeling|data warehousing|data governance|data quality|postgresql|mysql|sql server|oracle|mongodb|cassandra|dynamodb|redis|elasticsearch|neo4j|" +
  "tableau|power bi|looker|excel|qlik|superset|data visualization|dashboards|" +
  "aws|azure|gcp|google cloud|sagemaker|lambda|ec2|s3|ecs|eks|vertex ai|azure ml|bedrock|cloudformation|terraform|docker|kubernetes|helm|jenkins|github actions|gitlab ci|ci/cd|git|linux|microservices|rest apis|graphql|grpc|fastapi|flask|django|spring boot|node.js|react|angular|vue|next.js|" +
  "oauth|oidc|openid connect|saml|okta|auth0|azure ad|entra id|scim|sso|single sign-on|iam|mfa|zero trust|ping identity|sailpoint|cyberark|" +
  "agile|scrum|jira|confluence|stakeholder management|product management|project management|" +
  "cybersecurity|soc 2|hipaa|gdpr|pci|siem|splunk|penetration testing|tcp/ip|" +
  "salesforce|sap|servicenow|hubspot|figma|ux research|seo|google analytics"
).split("|");
const ATS_STOP = new Set(
  "candidate candidates looking seeking responsible opportunity position positions duties hybrid onsite local about above across after again also among and any are around based been before being both but can could daily day does doing each either etc every few from further have having help here highly ideal into its join just like make more most must need needs new not now our out over own per plus preferred qualifications related required requirements responsibilities role roles same should some strong such team teams than that their them then there these they this those through using very well what when where which while who will with within without work working would year years you your able ability across all including include includes experience experienced knowledge skills skill understanding familiarity proficiency proficient candidate company position opportunity apply applicants benefits salary equal employer status disability veteran gender race religion national origin".split(" "),
);
const atsJobCache = new WeakMap();
// The stop words as stems too, since description words are stemmed ("candidates" → "candidat").
let atsStopStemSet = null;
const atsStopStems = () => (atsStopStemSet ||= new Set([...ATS_STOP].map((w) => atsStem(w))));
// Verb/noun forms count as the same keyword: built/build, deployed/deploying/deploy.
const ATS_IRREGULAR = { built: "build", led: "lead", wrote: "write", ran: "run", made: "make", grew: "grow", drove: "drive", taught: "teach", won: "win", began: "begin", brought: "bring", designed: "design" };
function atsStem(w) {
  if (ATS_IRREGULAR[w]) return ATS_IRREGULAR[w];
  if (w.length > 5) return w.replace(/(ing|ed|es|e|s)$/, "");
  return w;
}
function atsTokens(text) {
  return searchTokens(text).map(atsStem);
}
const atsTextCache = new Map();
function atsTokStr(text) {
  let hit = atsTextCache.get(text);
  if (hit) return hit;
  let s = ` ${atsTokens(text).join(" ")} `;
  if (atsTextCache.size > 200) atsTextCache.clear();
  atsTextCache.set(text, s);
  return s;
}
const atsTermCache = new Map();
function atsTermKey(term) {
  let k = atsTermCache.get(term);
  if (k === undefined) atsTermCache.set(term, (k = atsTokens(term).join(" ")));
  return k;
}
const atsFirstCache = new Map();
const atsSetCache = new Map();
// Word set for a token string, so most terms are rejected with one lookup.
function atsWordSet(tokStr) {
  let s = atsSetCache.get(tokStr);
  if (!s) {
    if (atsSetCache.size > 300) atsSetCache.clear();
    atsSetCache.set(tokStr, (s = new Set(tokStr.split(" "))));
  }
  return s;
}
// Other wording that shows the same skill: "ETL pipelines" is data pipeline work.
const ATS_EVIDENCE = {
  "data pipelines": ["etl pipelines", "elt pipelines", "spark pipelines", "pyspark pipelines", "streaming pipelines", "batch pipelines", "ingestion pipelines", "data pipeline", "etl"],
  "rest apis": ["rest api", "restful", "restful apis"],
  "data warehousing": ["data warehouse", "snowflake", "redshift", "bigquery", "synapse"],
  "data modeling": ["dimensional modeling", "data models", "star schema", "schema design"],
  "data visualization": ["dashboards", "tableau", "power bi", "looker"],
  "ci/cd": ["github actions", "gitlab ci", "jenkins"],
  "machine learning": ["ml models", "ml model", "ml pipelines"],
  "single sign-on": ["sso"],
  "sso": ["single sign-on"],
  // Same thing, different names (both directions where it makes sense).
  aws: ["amazon web services"],
  gcp: ["google cloud platform", "google cloud"],
  "google cloud": ["gcp", "google cloud platform"],
  azure: ["microsoft azure"],
  postgresql: ["postgres"],
  kubernetes: ["k8s", "eks", "aks", "gke"],
  "scikit-learn": ["sklearn", "scikit learn"],
  "sql server": ["mssql", "ms sql", "t-sql", "tsql"],
  "power bi": ["powerbi"],
  "a/b testing": ["ab testing", "split testing", "a/b tests"],
  "hugging face": ["huggingface"],
  spark: ["pyspark", "apache spark", "spark sql", "spark streaming"],
  go: ["golang"],
  nlp: ["natural language processing"],
  "natural language processing": ["nlp"],
  llm: ["llms", "large language model", "large language models", "gpt-4", "claude", "llama"],
  "generative ai": ["genai", "gen ai", "llm", "llms", "large language models"],
  rag: ["retrieval augmented generation", "retrieval-augmented generation"],
  "deep learning": ["neural networks", "neural network"],
  "machine learning": ["ml models", "ml model", "ml pipelines", "ml engineering"],
  javascript: ["node.js", "nodejs"],
  "ci/cd": ["github actions", "gitlab ci", "jenkins", "continuous integration"],
  statistics: ["statistical analysis", "statistical modeling"],
  "computer vision": ["image classification", "object detection"],
  excel: ["microsoft excel", "ms excel"],
  "openid connect": ["oidc"],
  oidc: ["openid connect"],
  etl: ["elt", "data pipelines", "data pipeline"],
};
// Words that are also ordinary English ("go", "excel at", "react to"): count them only when
// written the way the skill is, on the job side and on the resume side.
const ATS_AMBIGUOUS = {
  go: /\bgolang\b|\bGo\s*(?:\(|programming|language|lang\b|developer|engineer|services|microservices)|(?:[,/|•:(]\s*)Go\b(?!\s+(?:to|above|beyond|live|through|over))|\bGo\s*[,/|)]/i,
  r: /(?:^|[,/|•:(])\s*R\s*(?=[,/|)]|$)|\bR\s+(?:programming|language|studio|shiny)\b|\bRStudio\b|\btidyverse\b|\bggplot/m,
  excel: /\b(?:Excel|EXCEL)\b(?!\s+(?:at|in)\b)/,
  swift: /\bSwift(?:UI)?\b/,
  rust: /\bRust\b/,
  react: /\bReact(?:\.?js|JS| Native)?\b/,
  lambda: /\b(?:AWS\s+)?Lambda\b/,
  helm: /\bHelm\b/,
  oracle: /\b(?:Oracle|ORACLE)\b/,
  flask: /\bFlask\b/,
  chroma: /\bChroma(?:DB)?\b/,
  snowflake: /\bSnowflake\b/,
  sap: /\bSAP\b/,
  looker: /\bLooker\b/,
  spark: /\bSpark\b|pyspark/i,
};
function atsWritten(term, raw) {
  let re = ATS_AMBIGUOUS[term];
  return !re || re.test(String(raw || ""));
}
const atsEvidenceKeys = new Map();
function atsEvidenceFor(t) {
  if (!atsEvidenceKeys.size) for (let [k, alts] of Object.entries(ATS_EVIDENCE)) atsEvidenceKeys.set(atsTermKey(k), alts);
  return atsEvidenceKeys.get(t) || [];
}
const atsPosCache = new Map();
// Every word of a multi-word skill within a few words of each other, in any order:
// "Governance & Reliability: Data lineage" shows data governance.
function atsNear(tokStr, words) {
  let pos = atsPosCache.get(tokStr);
  if (!pos) {
    if (atsPosCache.size > 100) atsPosCache.clear();
    pos = new Map();
    tokStr.trim().split(" ").forEach((w, i) => (pos.get(w) || pos.set(w, []).get(w)).push(i));
    atsPosCache.set(tokStr, pos);
  }
  let span = words.length + 2,
    lists = words.map((w) => pos.get(w) || []);
  if (lists.some((l) => !l.length)) return false;
  return lists[0].some((p0) => lists.slice(1).every((l) => l.some((p) => Math.abs(p - p0) <= span)));
}
function atsHas(tokStr, term) {
  let t = atsTermKey(term);
  if (!t) return false;
  let first = atsFirstCache.get(t);
  if (first === undefined) atsFirstCache.set(t, (first = t.split(" ")[0]));
  let set = atsWordSet(tokStr);
  if (set.has(first) && (t === first || tokStr.includes(` ${t} `))) return true;
  let words = t.split(" ");
  if (words.length > 1 && words.length <= 3 && words.every((w) => set.has(w)) && atsNear(tokStr, words)) return true;
  return atsEvidenceFor(t).some((alt) => {
    let a = atsTermKey(alt);
    return a && tokStr.includes(` ${a} `);
  });
}
// A job title without requisition numbers: "Databricks Data Engineer/ 116431-1" → "Databricks Data Engineer".
function atsCleanTitle(title) {
  return String(title || "")
    .replace(/\b(?:(?:job|req(?:uisition)?|position)[\s-]*)?(?:id|no\.?|number)\b\s*[:#]?\s*[A-Z]{0,4}-?\d[\w-]*/gi, " ")
    .replace(/#\s*[A-Z]{0,4}-?\d[\w-]*/gi, " ")
    .replace(/(?:^|[\s/|–—-])\s*[A-Z]{0,3}-?\d{4,}(?:[-_.]\d+)*\b/g, " ")
    .replace(/[\s/|,:–—-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
window.atsCleanTitle = atsCleanTitle;
function atsDegreeLevel(text) {
  let t = String(text || "");
  if (/\b(ph\.?d|doctorate|doctoral)\b/i.test(t)) return 3;
  if (/\b(master'?s?|m\.?s\.?c?\b|m\.?tech|mba|m\.?eng|ms in|ms,)/i.test(t)) return 2;
  if (/\b(bachelor'?s?|b\.?s\.?c?\b|b\.?tech|b\.?e\.?\b|b\.?a\.?\b|undergraduate degree|bs in|ba in)/i.test(t)) return 1;
  return 0;
}
// What the job asks for: skills (weighted), keywords, title, years, degree.
function atsJobProfile(job) {
  let cached = atsJobCache.get(job);
  if (cached) return cached;
  let desc = (typeof plainText === "function" ? plainText(job.description || "") : String(job.description || "")).slice(0, 9000),
    sentences = desc.split(/\n|(?<=[.;!?])\s+/),
    // Tokenize each sentence once; the whole description is their concatenation.
    sentTokens = sentences.map((s) => atsTokens(s)),
    descTokens = sentTokens.flat(),
    tok = ` ${[...atsTokens(job.title || ""), ...descTokens, ...atsTokens((job.tags || []).join(", "))].join(" ")} `,
    req = sentTokens.filter((t, i) => /requir|must|qualif|experience (with|in)|proficien|expert|strong|hands-on|you have|you bring|minimum/i.test(sentences[i])).map((t) => ` ${t.join(" ")} `).join(" | "),
    pref = sentTokens.filter((t, i) => /prefer|nice to have|bonus|a plus|desired/i.test(sentences[i])).map((t) => ` ${t.join(" ")} `).join(" | "),
    skills = [];
  let weightFor = (term) => {
    let inReq = atsHas(req, term),
      inPref = atsHas(pref, term),
      count = 0,
      needle = ` ${atsTermKey(term)} `;
    for (let at = tok.indexOf(needle); at >= 0 && count < 2; at = tok.indexOf(needle, at + 1)) count++;
    return inReq || count >= 2 ? 2 : inPref ? 0.7 : 1;
  };
  for (let term of ATS_SKILLS) {
    if (!atsHas(tok, term) || !atsWritten(term, `${job.title || ""}\n${desc}\n${(job.tags || []).join(", ")}`)) continue;
    let key = atsTermKey(term);
    if (skills.some((s) => s.key === key)) continue;
    skills.push({ term, key, weight: weightFor(term) });
  }
  // Named tools the dictionary doesn't know, from requirement lines (e.g. "Snowflake", "dbt Cloud").
  for (let s of sentences.filter((l) => /requir|qualif|experience with|proficien|knowledge of|familiar|skills|prefer|must/i.test(l)))
    for (let m of s.matchAll(/\b([A-Z][a-zA-Z0-9+#.]*[A-Z0-9+#][a-zA-Z0-9+#.]*|[A-Z][a-z]+[A-Z][A-Za-z]+)\b/g)) {
      let t = m[1].replace(/\.$/, ""),
        key = atsTermKey(t);
      if (t.length > 1 && t.length < 30 && key && !/^(US|USA|EEO|EOE|PTO|LLC|INC|OR|AND|THE|IT|HR|OK|EST|PST|CST|EDT|BS|BA|MS|MA|MBA|PHD|CS|EE|GPA|STEM|USD|ID|WFH|FTE|W2|C2C|H1B|ADA|DEI|II|III|IV|401K|NY|CA|TX|FL|WA|NJ|GC|EAD|OPT|CPT)$/i.test(t) && !/^\d/.test(t) && !skills.some((x) => x.key === key))
        skills.push({ term: t, key, weight: /prefer|nice to have|bonus|plus/i.test(s) ? 0.7 : 1.5 });
    }
  skills = skills.slice(0, 32);
  let skillTokens = new Set(skills.flatMap((s) => s.key.split(" "))),
    counts = new Map();
  for (let w of descTokens) {
    if (w.length < 4 || ATS_STOP.has(w) || ATS_STOP.has(w + "s") || atsStopStems().has(w) || SEARCH_MODIFIERS.has(w) || skillTokens.has(w) || /^\d/.test(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  let titleCore = coreTokens(searchTokens(atsCleanTitle(job.title).replace(/\([^)]*\)/g, " "))).filter((w) => !SEARCH_MODIFIERS.has(w) && !/^\d/.test(w)).map(atsStem);
  for (let w of titleCore) if (!skillTokens.has(w)) counts.set(w, (counts.get(w) || 0) + 3);
  let keywords = [...counts]
    .filter(([w, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([w]) => w);
  let years = typeof jobYears === "function" ? jobYears(job) : null,
    cleanTitle = atsCleanTitle(job.title).toLowerCase(),
    entry = /\b(intern|internship|junior|jr\.?|entry[- ]level|new grad|graduate|apprentice)\b/.test(cleanTitle),
    impliedYears = years ? null : /\b(principal|staff|distinguished|architect|director|head of|vp)\b/.test(cleanTitle) ? 7 : /\b(lead|manager)\b/.test(cleanTitle) ? 6 : /\b(senior|sr\.?)\b|\b(iii|iv)\b/.test(cleanTitle) ? 5 : /\bii\b|\bmid[- ]level\b/.test(cleanTitle) ? 2 : null,
    degree = /\b(degree|bachelor|master|ph\.?d|b\.?s\.|m\.?s\.)\b/i.test(desc) ? Math.max(1, atsDegreeLevel(desc.match(/[^.]*\b(degree|bachelor|master|ph\.?d)[^.]*/i)?.[0] || "")) : 0;
  // Keywords are compared as word stems ("apach", "candidat"); show them as the job writes them.
  let labels = {};
  for (let w of String(desc + " " + (job.title || "")).toLowerCase().match(/[a-z][a-z0-9+#.-]*[a-z0-9+#]/g) || []) {
    let k = atsStem(w);
    if (keywords.includes(k) && (!labels[k] || w.length < labels[k].length)) labels[k] = w;
  }
  let orEquivalent = /\bor equivalent (?:practical |work |professional )?experience\b|\bequivalent experience\b/i.test(desc),
    profile = { skills, keywords, keywordLabels: labels, titleCore, title: job.title || "", years, impliedYears, entry, degree, orEquivalent };
  atsJobCache.set(job, profile);
  return profile;
}
// The resume split by section: text under Experience/Projects, Summary (and the top of the page),
// Skills, and everything else (Education, Certifications, ...).
const atsSectionCache = new Map();
function atsResumeSections(text) {
  let hit = atsSectionCache.get(text);
  if (hit) return hit;
  let out = { experience: [], summary: [], skills: [], other: [] },
    cur = "summary",
    found = false;
  for (let line of String(text).split("\n")) {
    let key = jobloomSectionKey(line);
    if (key) {
      found = found || key === "experience" || key === "projects";
      cur = key === "experience" || key === "projects" ? "experience" : key === "summary" ? "summary" : key === "skills" ? "skills" : "other";
      // "Skills: Python, SQL" keeps the text after the heading.
      let rest = line.replace(/^[^:]*:\s*/, "");
      if (rest !== line && rest.trim()) out[cur].push(rest);
      continue;
    }
    out[cur].push(line);
  }
  let sec = { hasExperience: found, raw: {}, tok: {} };
  for (let k of Object.keys(out)) {
    sec.raw[k] = out[k].join("\n");
    sec.tok[k] = atsTokStr(sec.raw[k]);
  }
  if (atsSectionCache.size > 50) atsSectionCache.clear();
  atsSectionCache.set(text, sec);
  return sec;
}
// Lines that hold titles: the header above the first section (name, headline) and the
// short non-bullet lines in Experience ("Senior Data Engineer, Northwind, 2021 – Present").
function atsTitleLines(text) {
  let sec = atsResumeSections(text),
    all = String(text).split("\n").map((l) => l.trim()).filter(Boolean),
    first = all.findIndex((l) => jobloomSectionKey(l)),
    top = all.slice(0, first < 0 ? 4 : Math.min(first, 6)),
    roles = sec.raw.experience.split("\n").map((l) => l.trim()).filter((l) => l && l.length < 110 && !/^(?:[•●▪*–-]|\d+[.)])\s/.test(l));
  return [...top, ...roles].join("\n");
}
// Where a skill shows up, as its strength (0 = not shown, or a common word not written as the skill).
function atsSkillStrength(term, text, tok) {
  if (!atsHas(tok, term) || !atsWritten(term, text)) return 0;
  let sec = atsResumeSections(text);
  if (!sec.hasExperience) return 1; // can't tell sections apart: don't punish the layout
  for (let k of ["experience", "summary", "skills", "other"]) if (atsHas(sec.tok[k], term) && atsWritten(term, sec.raw[k])) return ATS_STRENGTH[k];
  return ATS_STRENGTH.other;
}
// Years of work: date ranges in Experience (not school dates), merged so overlaps count once,
// or a stated "8+ years of experience", whichever is larger.
function atsResumeYears(text) {
  let sec = atsResumeSections(text),
    stated = [...String(text).matchAll(/\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:\w+\s+){0,3}?(?:experience|exp\b)/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 45);
  if (sec.hasExperience) text = sec.raw.experience;
  else text = String(text);
  let now = new Date().getFullYear() + new Date().getMonth() / 12,
    spans = [];
  // "2019 – 2024", "Jan 2021 – Present", "Jun 2021 - Mar 2023", "06/2021 – 03/2023", "March 2020 to Current".
  // Months make it precise; a year alone counts from January (start) or mid-year (end).
  const MON = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec",
    monthOf = (w) => (w ? "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(w.slice(0, 3).toLowerCase()) / 3 + 1 : 0),
    range = new RegExp(`(?:\\b(${MON})[a-z]*\\.?,?\\s*|\\b(\\d{1,2})\\s*[/.-]\\s*)?\\b((?:19|20)\\d{2})\\s*(?:[-–—]|to|until|through)\\s*(?:(${MON})[a-z]*\\.?,?\\s*|(\\d{1,2})\\s*[/.-]\\s*)?((?:19|20)\\d{2}|present|current|now|today|date)\\b`, "gi");
  for (let m of String(text).matchAll(range)) {
    let m1 = monthOf(m[1]) || (Number(m[2]) >= 1 && Number(m[2]) <= 12 ? Number(m[2]) : 0),
      m2 = monthOf(m[4]) || (Number(m[5]) >= 1 && Number(m[5]) <= 12 ? Number(m[5]) : 0),
      a = Number(m[3]) + (m1 ? (m1 - 1) / 12 : 0),
      b = /\d/.test(m[6]) ? Number(m[6]) + (m2 ? m2 / 12 : 0.5) : now;
    if (b >= a && b - a < 45) spans.push([a, b]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0,
    cur = null;
  for (let s of spans) {
    if (!cur || s[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [...s];
    } else cur[1] = Math.max(cur[1], s[1]);
  }
  if (cur) total += cur[1] - cur[0];
  return Math.max(Math.round(total * 10) / 10, stated.length ? Math.max(...stated) : 0);
}
function atsFormat(text) {
  let t = String(text || ""),
    lines = t.split("\n"),
    has = (key) => typeof jobloomSectionKey === "function" && lines.some((l) => jobloomSectionKey(l) === key),
    words = t.split(/\s+/).filter(Boolean).length,
    checks = [
      ["contact email", /[\w.+-]+@[\w-]+\.[\w.]+/.test(t)],
      ["Experience section", has("experience")],
      ["Skills section", has("skills")],
      ["Education section", has("education")],
      ["bullet points", lines.filter((l) => /^\s*(?:[•●▪*-]|\d+[.)])\s+/.test(l)).length >= 3 || lines.filter((l) => l.trim().length > 60).length >= 4],
      [words < 250 ? "more content (at least 300 words)" : "a shorter resume (under 2,000 words)", words >= 250 && words <= 2000],
    ];
  return { pct: checks.filter((c) => c[1]).length / checks.length, missing: checks.filter((c) => !c[1]).map((c) => c[0]) };
}
function atsBreakdown(job, resumeText) {
  let text = String(resumeText || "");
  if (!text.trim() || !job) return null;
  let p = atsJobProfile(job),
    tok = atsTokStr(text),
    skillTotal = p.skills.reduce((a, s) => a + s.weight, 0),
    strengths = p.skills.map((s) => ({ s, k: atsSkillStrength(s.term, text, tok) })),
    skillHit = strengths.filter((x) => x.k > 0),
    skillPct = skillTotal ? skillHit.reduce((a, x) => a + x.s.weight * x.k, 0) / skillTotal : null,
    kwHit = p.keywords.filter((w) => tok.includes(` ${w} `)),
    // Too few keywords to mean much: skills carry that weight instead.
    kwPct = p.keywords.length >= 3 ? kwHit.length / p.keywords.length : null,
    titlePct = null;
  if (p.titleCore.length) {
    // The title counts fully when it's a title you've held or your headline, less when it's
    // only mentioned somewhere ("moving into data engineering").
    let heads = atsTokStr(atsTitleLines(text)),
      phrase = ` ${p.titleCore.join(" ")} `,
      inHeads = p.titleCore.filter((w) => heads.includes(` ${w} `)).length,
      inAll = p.titleCore.filter((w) => tok.includes(` ${w} `)).length,
      n = p.titleCore.length;
    titlePct = heads.includes(phrase) ? 1 : inHeads === n ? 0.8 : tok.includes(phrase) ? 0.6 : Math.max((inHeads / n) * 0.6, (inAll / n) * 0.4);
  }
  // Years: an explicit requirement is strict (falls off faster than linear); one implied by
  // the title ("Senior") is gentler. A very experienced person on an entry-level job is a weaker fit.
  let have = atsResumeYears(text),
    need = p.years || p.impliedYears || null,
    expPct = null,
    expNote = "";
  if (p.years) expPct = have >= p.years ? 1 : Math.pow(have / p.years, 1.5);
  else if (p.impliedYears) (expPct = Math.min(1, have / p.impliedYears)), (expNote = "implied by the job title");
  if (p.entry && have >= 6) (expPct = 0.75), (expNote = "entry-level role; your experience is well above it");
  // Years only count fully when the work is related: with little skill evidence, they count less.
  let related = skillPct ?? kwPct ?? 1;
  if (expPct !== null && related < 0.4) (expPct *= related / 0.4), (expNote = expNote || "little of it matches this job's skills");
  let eduHave = atsDegreeLevel(text),
    eduPct = !p.degree ? null : eduHave >= p.degree ? 1 : p.orEquivalent && have >= 4 ? 0.8 : eduHave ? 0.6 : 0,
    fmt = atsFormat(text),
    sec = atsResumeSections(text),
    where = (k) => (k >= 1 ? "experience" : k >= ATS_STRENGTH.summary ? "summary" : k >= ATS_STRENGTH.skills ? "skills list" : "elsewhere"),
    required = p.skills.filter((s) => s.weight >= 2),
    missingRequired = strengths.filter((x) => x.s.weight >= 2 && !x.k).map((x) => x.s.term),
    parts = {
      skills: {
        pct: skillPct,
        matched: skillHit.map((x) => x.s.term),
        missing: strengths.filter((x) => !x.k).sort((a, b) => b.s.weight - a.s.weight).map((x) => x.s.term),
        // Found, but not in work experience or projects: counts for less.
        weak: sec.hasExperience ? skillHit.filter((x) => x.k < 1).map((x) => ({ term: x.s.term, where: where(x.k) })) : [],
        required: required.map((s) => s.term),
        missingRequired,
      },
      keywords: { pct: kwPct, matched: kwHit, missing: p.keywords.filter((w) => !kwHit.includes(w)), labels: p.keywordLabels || {} },
      title: { pct: titlePct, title: p.title, core: p.titleCore },
      experience: { pct: expPct, need, have, implied: !p.years && !!p.impliedYears, entry: p.entry, note: expNote, fromDates: sec.hasExperience },
      education: { pct: eduPct, need: p.degree, have: eduHave, orEquivalent: p.orEquivalent },
      format: fmt,
    },
    weights = { ...ATS_WEIGHTS };
  // Parts the job doesn't express hand their weight to the parts it does, skills first:
  // nothing is scored as a free 100%.
  let give = (from, to) => ((weights[to] += weights[from]), (weights[from] = 0));
  if (skillPct === null && kwPct !== null) give("skills", "keywords");
  else if (kwPct === null && skillPct !== null) give("keywords", "skills");
  let main = skillPct !== null ? "skills" : kwPct !== null ? "keywords" : null;
  for (let k of ["experience", "education", "title"]) if (parts[k].pct === null && main) give(k, main);
  if (!main) {
    weights.skills = weights.keywords = 0;
    let left = Object.keys(weights).filter((k) => parts[k].pct !== null && weights[k]),
      sum = left.reduce((a, k) => a + weights[k], 0);
    for (let k of Object.keys(weights)) weights[k] = left.includes(k) && sum ? (weights[k] * 100) / sum : 0;
  }
  let total = 0;
  for (let k of Object.keys(weights)) total += weights[k] * (parts[k].pct ?? 0);
  // Must-haves: each required skill with no evidence anywhere costs 4 more points (up to 16).
  let penalty = Math.min(16, 4 * missingRequired.length);
  parts.skills.penalty = penalty;
  let score = Math.max(1, Math.min(99, Math.round(total - penalty)));
  return { score, parts, weights, penalty };
}
// Keep existing callers working: same shape as the old breakdown.
window.jobScoreBreakdown = function (job, resumeText) {
  let b = atsBreakdown(job, resumeText);
  if (!b) return { score: null, coverage: 0, prominence: 0, seniority: null, role: null, terms: [], matched: [] };
  let pct = (x) => (x === null || x === undefined ? null : Math.round(100 * x));
  return {
    score: b.score,
    coverage: pct(b.parts.skills.pct ?? b.parts.keywords.pct),
    prominence: pct(b.parts.keywords.pct ?? b.parts.skills.pct),
    role: pct(b.parts.title.pct),
    seniority: pct(b.parts.experience.pct),
    terms: [...b.parts.skills.matched, ...b.parts.skills.missing],
    matched: b.parts.skills.matched,
    ats: b,
  };
};
window.atsBreakdown = atsBreakdown;
window.atsJobProfile = atsJobProfile;
// The job details window: explains exactly how this score was reached.
window.atsDetailsHtml = function (job, b, shown, evidenceHtml, reqHtml) {
  let P = b.parts,
    e = (t) => (typeof esc === "function" ? esc(t) : String(t)),
    label = (t) => e(typeof skillLabel === "function" ? skillLabel(t) : t),
    pts = (k) => Math.round(b.weights[k] * (P[k].pct ?? 0)),
    of = (k) => Math.round(b.weights[k]),
    names = { skills: "Skills", keywords: "Keywords", title: "Title", experience: "Experience", education: "Education", format: "Format" },
    tally = Object.keys(names).filter((k) => of(k)).map((k) => `${names[k]} ${pts(k)}/${of(k)}`).join(" · "),
    must = new Set(P.skills.required),
    weak = new Map((P.skills.weak || []).map((w) => [w.term, w.where])),
    strong = P.skills.matched.filter((t) => !weak.has(t)),
    chip = (t, cls) => `<span class="m-chip ${cls}">${label(t)}${must.has(t) ? ' <b title="Must-have">★</b>' : ""}</span>`,
    X = P.experience,
    years = !X.need
      ? "The posting doesn’t ask for a number of years, so this part isn’t scored."
      : `${X.implied ? `A “${e(atsCleanTitle(job.title))}” title usually means about ${X.need}+ years` : `The posting asks for ${X.need}+ years`}. Your resume shows about ${Math.round(X.have * 10) / 10} years${X.fromDates ? " from the dates in your Experience section" : ""}.${X.note && X.note !== "implied by the job title" ? " " + e(X.note[0].toUpperCase() + X.note.slice(1)) + "." : ""}`,
    E = P.education,
    deg = ["no degree", "a bachelor’s", "a master’s", "a doctorate"],
    edu = !E.need ? "No degree requirement found, so this part isn’t scored." : `Asks for ${deg[E.need]}${E.orEquivalent ? " (or equivalent experience)" : ""}; your resume shows ${E.have ? deg[E.have] : "no degree"}.`,
    kw = (list) => list.map((w) => e(P.keywords.labels?.[w] || w)).join(", ");
  return `<div class="match-score-head"><strong>${shown ?? b.score}%</strong><span>resume match</span><small>${tally}${b.penalty ? ` · −${b.penalty} for missing must-haves` : ""}${shown !== undefined && shown !== b.score ? " · includes a small location preference boost" : ""}</small></div>
<div class="match-grid">
<div class="fit-panel fit-wide"><h3>Skills the job asks for <span class="fit-pts">${pts("skills")}/${of("skills")} pts</span></h3>
${strong.length ? `<p class="fit-sub">Shown in your work experience or projects (full credit)</p><div class="m-chips">${strong.map((t) => chip(t, "m-good")).join("")}</div>` : ""}
${weak.size ? `<p class="fit-sub">Only in your summary, skills list or elsewhere (partial credit)</p><div class="m-chips">${[...weak].map(([t, w]) => chip(t, "m-weak").replace("</span>", ` <i>${e(w)}</i></span>`)).join("")}</div>` : ""}
${P.skills.missing.length ? `<p class="fit-sub">Not found in your resume</p><div class="m-chips">${P.skills.missing.map((t) => chip(t, "m-miss")).join("")}</div>` : ""}
${!P.skills.matched.length && !P.skills.missing.length ? "<p>No named skills found in this posting; keywords carry the score.</p>" : ""}
<div class="fit-hint">★ = must-have (in a requirements line or repeated). ${b.penalty ? `Each must-have with no evidence costs 4 more points: −${b.penalty}.` : "No must-haves missing."} Synonyms count (Postgres = PostgreSQL, k8s = Kubernetes, GenAI = generative AI).</div></div>
<div class="fit-panel"><h3>Job keywords${of("keywords") ? ` <span class="fit-pts">${pts("keywords")}/${of("keywords")} pts</span>` : ""}</h3>${of("keywords") ? `<p class="fit-good">${P.keywords.matched.length ? kw(P.keywords.matched) : "None found"}</p>${P.keywords.missing.length ? `<p class="fit-missing">Missing: ${kw(P.keywords.missing)}</p>` : ""}` : "<p>Too few repeated words in this posting to score; their points go to skills.</p>"}</div>
<div class="fit-panel"><h3>Job title <span class="fit-pts">${pts("title")}/${of("title")} pts</span></h3><p>${P.title.pct === null ? "No title words to compare." : P.title.pct >= 1 ? `“${e(atsCleanTitle(job.title))}” appears in your resume.` : `${Math.round(P.title.pct * 100)}% of the title’s main words (${e(P.title.core.join(", "))}) appear in your resume.`}</p></div>
<div class="fit-panel"><h3>Years of experience <span class="fit-pts">${pts("experience")}/${of("experience")} pts</span></h3><p>${years}</p><div class="fit-hint">School dates aren’t counted. Short of a stated requirement, credit drops faster than the gap.</div></div>
<div class="fit-panel"><h3>Education <span class="fit-pts">${pts("education")}/${of("education")} pts</span></h3><p>${edu}</p></div>
<div class="fit-panel"><h3>Experience evidence in your resume</h3><ul>${evidenceHtml || ""}</ul></div>
<div class="fit-panel"><h3>Requirements to review</h3><ul>${reqHtml || ""}</ul></div>
</div><div class="analysis-note">Parts the posting doesn’t ask about give their points to skills, so nothing is free. ${P.format.missing.length ? `Format (${pts("format")}/${of("format")}): add ${e(P.format.missing.join(", "))}. ` : ""}This is an estimate from the text of your resume and the posting, not an employer’s ATS result.</div>`;
};
