const KEY = window.LB_STORAGE_KEY || "jobloom.v1";
let data = load();
function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || { profile: {}, jobs: [] };
  } catch {
    return { profile: {}, jobs: [] };
  }
}
// Saving with more than one tab open: each tab remembers the saved copy it last saw. If another tab
// has saved since, its changes are merged in first (item by item: whatever this tab didn't change
// takes the other tab's version, deletions included), so an older tab never undoes newer work.
let lastSavedText = localStorage.getItem(KEY);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isItemList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === "object" && typeof x.id === "string");
function mergeValue(base, theirs, mine) {
  if (sameJson(mine, base)) return theirs;
  if (sameJson(theirs, base)) return mine;
  return mine; // both changed it: this tab's change wins
}
function mergeList(base = [], theirs = [], mine = []) {
  const byId = (list) => new Map(list.map((x) => [x.id, x])),
    b = byId(Array.isArray(base) ? base : []),
    t = byId(theirs),
    m = byId(mine),
    out = [];
  for (const item of mine) {
    const id = item.id;
    if (t.has(id)) out.push(mergeValue(b.get(id), t.get(id), item) === item ? item : t.get(id));
    else if (!b.has(id) || !sameJson(item, b.get(id))) out.push(item); // added here, or changed here after they deleted it
    // else: deleted in the other tab and unchanged here → stays deleted
  }
  for (const item of theirs) if (!m.has(item.id) && !b.has(item.id)) out.push(item); // added in the other tab
  return out;
}
function mergeInto(base, theirs, mine) {
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const bv = base?.[k],
      tv = theirs[k],
      mv = mine[k];
    if (!(k in theirs)) {
      if (k in (base || {}) && sameJson(mv, bv)) delete mine[k]; // removed in the other tab
      continue;
    }
    if (!(k in mine)) {
      if (!(k in (base || {}))) mine[k] = tv; // added in the other tab
      continue;
    }
    if ((isItemList(tv) || isItemList(mv)) && Array.isArray(tv) && Array.isArray(mv)) mine[k] = mergeList(bv, tv, mv), mv.splice(0, mv.length, ...mine[k]), (mine[k] = mv);
    else if (tv && mv && typeof tv === "object" && typeof mv === "object" && !Array.isArray(tv) && !Array.isArray(mv)) mergeInto(bv && typeof bv === "object" ? bv : {}, tv, mv);
    else mine[k] = mergeValue(bv, tv, mv);
  }
  return mine;
}
// Bring another tab's saved changes into this tab's copy (same object, so references stay valid).
function takeOtherTabChanges(currentText) {
  if (!currentText || currentText === lastSavedText) return false;
  try {
    mergeInto(lastSavedText ? JSON.parse(lastSavedText) : {}, JSON.parse(currentText), data);
  } catch {
    return false;
  }
  lastSavedText = currentText;
  return true;
}
function persist() {
  takeOtherTabChanges(localStorage.getItem(KEY));
  const text = JSON.stringify(data);
  localStorage.setItem(KEY, text);
  lastSavedText = text;
  updateUI();
}
window.mergeTabData = mergeInto;
// The same posting under different links ("?jk=1&from=serp" vs "?jk=1&tk=abc"): a key made of the site
// and the posting's own ID, without tracking parameters. Used to spot postings already in the tracker.
const POSTING_ID_PARAMS = /^(jk|vjk|jl|joblistingid|currentjobid|gh_jid|jobid|job_id|jobpostingid|postingid|pid|id|job|jid|req|reqid|requisitionid|ref_num|oid)$/i;
function postingKey(url) {
  let u;
  try {
    u = new URL(String(url || ""));
  } catch {
    return String(url || "").trim().toLowerCase();
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|uk|ca|in)\./, ""),
    path = u.pathname.replace(/\/+$/, "").toLowerCase(),
    q = (name) => [...u.searchParams].find(([k]) => k.toLowerCase() === name)?.[1];
  if (/(^|\.)indeed\./.test(host) && (q("jk") || q("vjk"))) return `indeed:${(q("jk") || q("vjk")).toLowerCase()}`;
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const id = (path.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/) || [])[1] || q("currentjobid");
    if (id) return `linkedin:${id}`;
  }
  if (/(^|\.)glassdoor\./.test(host)) {
    const id = q("jl") || q("joblistingid") || (path.match(/(\d{9,})/) || [])[1];
    if (id) return `glassdoor:${String(id).toLowerCase()}`;
  }
  const kept = [...u.searchParams]
    .filter(([k]) => POSTING_ID_PARAMS.test(k))
    .map(([k, v]) => `${k.toLowerCase()}=${v}`)
    .sort();
  return `${host}${path}${kept.length ? "?" + kept.join("&") : ""}`;
}
window.postingKey = postingKey;
// True when the tracker already has this posting (same link, or the same posting under another link).
window.trackedPosting = function (url) {
  if (!url) return null;
  const key = postingKey(url);
  return data.jobs.find((x) => x.url && (x.url === url || postingKey(x.url) === key)) || null;
};
// Another tab saved: show its changes here right away.
window.addEventListener("storage", (e) => {
  if (e.key !== KEY || !takeOtherTabChanges(e.newValue)) return;
  updateUI();
  // Redraw the open page, unless a window (job details, editor) is open over it.
  const page = document.querySelector("[data-page].active")?.dataset.page;
  if (page && !document.querySelector("#modalroot .modal, #modalroot > *")) navigate(page);
});
// Stricter percent-encoding: also encodes ' ( ) * ! so an encoded value can never
// break out of the quoted argument of an inline click handler.
const lbEncode = window.encodeURIComponent;
window.encodeURIComponent = (v) => lbEncode(v).replace(/['()*!]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
// Links from job feeds must be ordinary web links: block javascript: and data: links everywhere,
// except the "Save to The Looney Bin" bookmark button, which is generated by this app.
function lbBlockUnsafeLink(e) {
  let a = e.target.closest?.("a[href]");
  if (!a || a.hasAttribute("data-lb-bookmarklet")) return;
  if (/^\s*(javascript|data|vbscript):/i.test(a.getAttribute("href") || "")) {
    e.preventDefault();
    e.stopPropagation();
  }
}
for (const type of ["click", "auxclick"]) document.addEventListener(type, lbBlockUnsafeLink, true);
// Easy Apply labels on job cards. Kept out of the job's tags, which feed match scoring.
function easyApplyBadges(x) {
  if (!x?.easyApply) return "";
  return '<span class="tag tag-ea">⚡ Easy Apply</span>' + (x.easyApply.verified ? '<span class="tag tag-verified" title="Recruiter’s work email confirmed on the company’s domain, jobs from the company’s own hiring system, approved by the site owner">✓ Verified employer</span>' : "");
}
function esc(x = "") {
  return String(x).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
function toast(s) {
  const r = document.getElementById("toastroot");
  r.innerHTML = `<div class="toast">${esc(s)}</div>`;
  setTimeout(() => (r.innerHTML = ""), 2600);
}
function navigate(p) {
  document
    .querySelectorAll('[id^="page-"]')
    .forEach((e) => e.classList.toggle("hidden", e.id !== "page-" + p));
  document
    .querySelectorAll("[data-page]")
    .forEach((e) => e.classList.toggle("active", e.dataset.page === p));
  document.getElementById("crumb").textContent = {
    home: "Overview",
    discover: "Find roles",
    tracker: "Applications",
    profile: "My profile",
    alerts: "Job alerts",
  }[p];
  if (p === "alerts" && typeof window.renderAlertsPage === "function") window.renderAlertsPage();
  if (p === "discover") renderJobs();
  if (p === "tracker") renderTracker();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document
  .querySelectorAll("[data-page]")
  .forEach((b) => (b.onclick = () => navigate(b.dataset.page)));
function profileReady() {
  let p = data.profile;
  return (
    [p.name, p.role, p.resume].filter((x) => String(x || "").trim()).length / 3
  );
}
function score(job) {
  let resume = (data.profile.resume || "").toLowerCase(),
    text = (
      job.title +
      " " +
      job.company +
      " " +
      job.description +
      " " +
      job.tags
    ).toLowerCase();
  let words = [
    ...new Set(
      (resume.match(/[a-z][a-z0-9+#.-]{2,}/g) || []).filter(
        (w) =>
          ![
            "with",
            "from",
            "that",
            "this",
            "your",
            "have",
            "will",
            "their",
            "work",
            "the",
            "and",
            "for",
            "you",
            "our",
            "are",
            "was",
            "has",
            "who",
            "all",
            "can",
            "not",
            "but",
            "job",
            "role",
            "team",
            "use",
            "using",
          ].includes(w),
      ),
    ),
  ];
  if (!words.length) return null;
  let hit = words.filter((w) => text.includes(w));
  return Math.min(
    96,
    Math.round(
      28 + (72 * hit.length) / Math.max(6, Math.min(18, words.length * 0.28)),
    ),
  );
}
function updateUI() {
  let j = data.jobs,
    p = data.profile;
  document.getElementById("navcount").textContent = j.length;
  document.getElementById("stat-app").textContent = j.length;
  document.getElementById("stat-progress").textContent = j.filter((x) =>
    ["Applied", "Interview"].includes(x.status),
  ).length;
  document.getElementById("stat-interview").textContent = j.filter(
    (x) => x.status === "Interview",
  ).length;
  let ready = Math.round(profileReady() * 100);
  document.getElementById("stat-ready").textContent = ready + "%";
  document.getElementById("setupbar").style.width = ready + "%";
  if (p.name) {
    document.getElementById("welcome").textContent =
      `Good to see you, ${p.name.split(" ")[0]}.`;
    document.getElementById("avatar").textContent = p.name
      .trim()[0]
      .toUpperCase();
    document.getElementById("profiletitle").textContent =
      `Your profile, ${p.name.split(" ")[0]}.`;
  }
  let recent = [...j].sort((a, b) => b.added - a.added).slice(0, 4),
    r = document.getElementById("recent");
  r.innerHTML = recent.length
    ? `<div class="table-wrap"><table class="tracker"><thead><tr><th>Role</th><th>Status</th><th>Added</th></tr></thead><tbody>${recent.map((x) => `<tr><td class="role-cell"><b>${esc(x.title)}</b><span>${esc(x.company)}</span></td><td>${statusPill(x.status)}</td><td>${new Date(x.added).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty"><div class="bigico">✦</div><strong>Your next chapter starts here.</strong><p>Save a role you like and it’ll show up here, along with your application progress.</p></div>`;
  fillProfile();
  renderJobs();
  renderTracker();
}
function fillProfile() {
  let p = data.profile;
  for (let k of [
    "name",
    "email",
    "role",
    "location",
    "salary",
    "details",
    "resume",
  ]) {
    let e = document.getElementById("p-" + k);
    if (e && document.activeElement !== e) e.value = p[k] || "";
  }
  document.getElementById("resume-label").textContent = p.resume
    ? "Resume added · " + p.resume.trim().split(/\s+/).length + " words"
    : "Add your resume text";
}
function saveProfile() {
  for (let k of [
    "name",
    "email",
    "role",
    "location",
    "salary",
    "details",
    "resume",
  ])
    data.profile[k] = document.getElementById("p-" + k).value.trim();
  persist();
  toast("Profile saved in this browser.");
}
document.getElementById("resume-file").onchange = async (e) => {
  let f = e.target.files[0];
  if (f) {
    document.getElementById("p-resume").value = await f.text();
    toast("Resume text imported. Save your profile to keep it.");
  }
};
document.getElementById("p-resume").oninput = () =>
  (document.getElementById("resume-label").textContent =
    "Resume text ready · save profile to keep it");
function searchBoards() {
  let q =
      document.getElementById("query").value.trim() || data.profile.role || "",
    loc =
      document.getElementById("location").value.trim() ||
      data.profile.location ||
      "";
  if (!q) {
    toast("Add a role or skill to start your search.");
    document.getElementById("query").focus();
    return;
  }
  let full = [q, loc].filter(Boolean).join(" "),
    enc = encodeURIComponent(full);
  let links = [
    ["Google Jobs", `https://www.google.com/search?q=${enc}&ibp=htl;jobs`],
    [
      "LinkedIn",
      `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(q)}&location=${encodeURIComponent(loc)}`,
    ],
    [
      "Indeed",
      `https://www.indeed.com/jobs?q=${encodeURIComponent(q)}&l=${encodeURIComponent(loc)}`,
    ],
    ["Wellfound", `https://wellfound.com/jobs`],
  ];
  document.getElementById("boardlinks").innerHTML = links
    .map(
      ([a, u]) =>
        `<a href="${u}" target="_blank" rel="noopener">↗ &nbsp;${a}</a>`,
    )
    .join("");
  toast("Search links are ready. Open a board, then save roles here.");
}
function renderJobs() {
  let arr = [...data.jobs],
    f = document.getElementById("matchfilter")?.value || "all";
  if (f === "high") arr = arr.filter((x) => (score(x) ?? 0) >= 70);
  if (document.getElementById("sortfilter")?.value === "match")
    arr.sort((a, b) => (score(b) ?? 0) - (score(a) ?? 0));
  else arr.sort((a, b) => b.added - a.added);
  document.getElementById("jobcount").textContent =
    `${arr.length} saved role${arr.length === 1 ? "" : "s"}`;
  let box = document.getElementById("jobs");
  if (!box) return;
  box.innerHTML = arr.length
    ? arr
        .map((x) => {
          let s = score(x);
          return `<article class="card job"><div class="jobtop"><div style="display:flex;gap:11px"><div class="companylogo">${esc((x.company || "?")[0].toUpperCase())}</div><div><h3>${esc(x.title)}</h3><div class="company">${esc(x.company)}${x.location ? " · " + esc(x.location) : ""}</div></div></div><span class="score">${s === null ? "Add resume" : s + "% match"}</span></div><div class="tags">${easyApplyBadges(x)}${
            (x.tags || [])
              .slice(0, 4)
              .map((t) => `<span class="tag">${esc(t)}</span>`)
              .join("") || '<span class="tag">Added by you</span>'
          }</div><div class="jobfoot"><span>${x.salary ? esc(x.salary) + " · " : ""}${statusPill(x.status)}</span><div style="display:flex;gap:7px"><button class="btn btn-sm" onclick="openDetails(decodeURIComponent('${encodeURIComponent(x.id)}'))">Details</button>${x.url ? `<a class="btn btn-sm" style="text-decoration:none" href="${esc(x.url)}" target="_blank" rel="noopener">Open role ↗</a>` : ""}</div></div></article>`;
        })
        .join("")
    : `<div class="empty" style="grid-column:1/-1"><div class="bigico">⌕</div><strong>No saved roles yet.</strong><p>Search a job board above, then use “Add a job” to save a role and compare it to your resume.</p><button class="btn btn-sm" style="margin-top:13px" onclick="openModal('job')">＋ Add your first role</button></div>`;
}
function statusPill(s) {
  return `<span class="status s-${(s || "Saved").toLowerCase()}">${esc(s || "Saved")}</span>`;
}
function renderTracker() {
  let box = document.getElementById("trackerwrap");
  if (!box) return;
  let f = document.getElementById("statusfilter")?.value || "all",
    arr = [...data.jobs]
      .filter((x) => f === "all" || x.status === f)
      .sort((a, b) => b.added - a.added);
  box.innerHTML = arr.length
    ? `<table class="tracker"><thead><tr><th>Role</th><th>Status</th><th>Match</th><th>Follow-up</th><th>Added</th><th></th></tr></thead><tbody>${arr.map((x) => `<tr><td class="role-cell"><b>${esc(x.title)}</b><span>${esc(x.company)}</span></td><td><select class="status s-${x.status.toLowerCase()}" onchange="setStatus(decodeURIComponent('${encodeURIComponent(x.id)}'),this.value)">${["Saved", "Applied", "Interview", "Offer", "Rejected", "Archived"].map((s) => `<option ${x.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td><td>${score(x) === null ? "—" : score(x) + "%"}</td><td>${x.follow ? esc(new Date(x.follow + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })) : "—"}</td><td>${new Date(x.added).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</td><td><button class="textlink" onclick="openDetails(decodeURIComponent('${encodeURIComponent(x.id)}'))">Open →</button></td></tr>`).join("")}</tbody></table>`
    : `<div class="empty"><div class="bigico">▤</div><strong>Nothing in the tracker yet.</strong><p>Add a job you’re considering or already applied to. You can update its status any time.</p></div>`;
}
function setStatus(id, s) {
  let x = data.jobs.find((j) => j.id === id);
  x.status = s;
  persist();
  toast("Application status updated.");
}
function openModal(mode) {
  if (mode === "job")
    document.getElementById("modalroot").innerHTML =
      `<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal"><div class="modalhead"><div><h2>Add a role to your search</h2><div class="sub">Save a job to compare it with your profile and track next steps.</div></div><button class="x" onclick="closeModal()">×</button></div><form onsubmit="saveJob(event)"><div class="field"><label>Job title *</label><input name="title" required placeholder="e.g. Senior Product Designer"></div><div class="field"><label>Company *</label><input name="company" required placeholder="Company name"></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="field"><label>Location</label><input name="location" placeholder="Remote, New York…"></div><div class="field"><label>Salary (optional)</label><input name="salary" placeholder="$100k–$130k"></div></div><div class="field"><label>Job posting URL</label><input name="url" type="url" placeholder="https://…"></div><div class="field"><label>Job description / skills</label><textarea name="description" placeholder="Paste the job description to get a more useful match estimate."></textarea></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="field"><label>Status</label><select name="status"><option>Saved</option><option>Applied</option><option>Interview</option><option>Offer</option><option>Rejected</option></select></div><div class="field"><label>Follow-up date</label><input type="date" name="follow"></div></div><div class="modalactions"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary">Save role</button></div></form></div></div>`;
}
function closeModal() {
  document.getElementById("modalroot").innerHTML = "";
}
function saveJob(e) {
  e.preventDefault();
  let f = new FormData(e.target);
  let x = Object.fromEntries(f.entries());
  x.id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
  x.added = Date.now();
  x.tags = [
    ...new Set(
      x.description.match(
        /\b(remote|hybrid|onsite|python|javascript|typescript|react|product|design|research|marketing|sales|data|sql|leadership|management|strategy|finance|engineering|ux|ui)\b/gi,
      ) || [],
    ),
  ].slice(0, 4);
  data.jobs.push(x);
  persist();
  closeModal();
  toast("Role saved to your pipeline.");
}
function openDetails(id) {
  let x = data.jobs.find((a) => a.id === id);
  if (!x) return;
  let sc = score(x),
    p = data.profile;
  let sal = p.salary ? `I’m targeting a salary range of ${p.salary}.` : "";
  let details = p.details || "";
  document.getElementById("modalroot").innerHTML =
    `<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal"><div class="modalhead"><div><div class="eyebrow">ROLE DETAILS</div><h2>${esc(x.title)}</h2><div class="sub">${esc(x.company)}${x.location ? " · " + esc(x.location) : ""}</div></div><button class="x" onclick="closeModal()">×</button></div><div class="detail"><span>Match estimate</span><b>${sc === null ? "Add resume to estimate" : sc + "% keyword overlap"}</b></div><div class="detail"><span>Current status</span><b>${esc(x.status)}</b></div>${x.follow ? `<div class="detail"><span>Follow up</span><b>${esc(new Date(x.follow + "T12:00").toLocaleDateString())}</b></div>` : ""}<div class="applybox"><b>Application prep</b><br>${p.name ? `Candidate: ${esc(p.name)}. ` : ""}${p.email ? `Contact: ${esc(p.email)}. ` : ""}${p.role ? `Target roles: ${esc(p.role)}. ` : ""}${sal} ${details ? esc(details) : "Add work authorization, availability, or other details in your profile."}<br><br>Review every detail and tailor your application to the role before you submit.</div>${x.description ? `<div class="field"><label>Saved job description</label><div class="help" style="max-height:120px;overflow:auto;white-space:pre-wrap">${esc(x.description)}</div></div>` : ""}<div class="modalactions"><button class="btn" onclick="deleteJob(decodeURIComponent('${encodeURIComponent(x.id)}'))">Remove</button><button class="btn" onclick="closeModal()">Done</button>${x.url ? `<a class="btn btn-primary" style="text-decoration:none" href="${esc(x.url)}" target="_blank" rel="noopener">Open application ↗</a>` : ""}</div></div></div>`;
}
function deleteJob(id) {
  data.jobs = data.jobs.filter((x) => x.id !== id);
  persist();
  closeModal();
  toast("Role removed.");
}
document.getElementById("today").textContent = new Date().toLocaleDateString(
  undefined,
  { weekday: "short", month: "short", day: "numeric" },
);
document.getElementById("query").value = data.profile.role || "";
document.getElementById("location").value = data.profile.location || "";
updateUI();
