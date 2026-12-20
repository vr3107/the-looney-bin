// Learning from you (stages 1–3 of docs/LEARNING.md).
//
// Stage 1 — feedback signals: what you do with jobs becomes labelled examples, with no extra
//   clicks. Saving or applying to a job = "interested" (label 1); hiding it = "not for me" (label 0);
//   an interview or offer counts extra. Each example keeps the job's features from that moment.
// Stage 2 — a personal ranking model: logistic regression trained right here in your browser on
//   those examples. It predicts how likely you are to want a job, re-orders search results when
//   "Picked for you" is chosen, and explains each pick from its largest feature contributions.
// Stage 3 — measuring it: before trusting the model, it's scored on examples it didn't train on.
//
// Everything stays in your own account data (data.learn); nothing is shared between people.
(function () {
  const MAX_EVENTS = 600,
    MIN_EACH = 5, // examples of each label needed before the model is used (cold start)
    HASH = 48; // buckets for title words (the hashing trick)
  const POSITIVE = { save: 1, apply: 1.5, interview: 3, offer: 4 },
    NEGATIVE = { hide: 1 };

  // ---------- features ----------
  // Fixed features first, then hashed title words. Each is scaled to roughly 0..1.
  const FIXED = [
    ["skills", "Skills you have"],
    ["keywords", "Job keywords on your resume"],
    ["title", "Job title matches your resume"],
    ["experience", "Years of experience fit"],
    ["education", "Education fit"],
    ["role", "Close to the roles you search"],
    ["remote", "Remote"],
    ["hybrid", "Hybrid"],
    ["onsite", "On-site"],
    ["salary", "Salary listed"],
    ["fresh", "Recently posted"],
    ["senior", "Senior or lead level"],
    ["entry", "Entry level"],
    ["contract", "Contract role"],
    ["company_site", "From the company’s own careers site"],
    ["easy_apply", "Easy Apply"],
  ];
  const DIM = FIXED.length + HASH;
  const STOP = new Set("and or the of for in a an to with at on i ii iii iv sr jr remote hybrid us usa".split(" "));
  const titleWords = (t) => [...new Set(String(t || "").toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length > 1 && !STOP.has(w)))];
  // The hashing trick: any word maps to one of HASH slots, so the model can learn word
  // preferences ("analytics", "platform") without a fixed vocabulary.
  function bucket(word) {
    let h = 2166136261;
    for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
    return (h >>> 0) % HASH;
  }
  function features(job) {
    let x = new Array(DIM).fill(0),
      set = (k, v) => (x[FIXED.findIndex((f) => f[0] === k)] = Math.max(0, Math.min(1, Number(v) || 0))),
      text = typeof activeResume === "function" ? activeResume()?.text || "" : "",
      b = text && window.atsBreakdown ? window.atsBreakdown(job, text) : null;
    if (b) {
      set("skills", b.parts.skills.pct ?? b.parts.keywords.pct ?? 0.5);
      set("keywords", b.parts.keywords.pct ?? b.parts.skills.pct ?? 0.5);
      // A part the job doesn't ask about is no gap (1), as before.
      set("title", b.parts.title.pct ?? 1);
      set("experience", b.parts.experience.pct ?? 1);
      set("education", b.parts.education.pct ?? 1);
    }
    set("role", job.roleScore != null ? job.roleScore / 100 : 0.5);
    let wp = typeof jobWorkplace === "function" ? jobWorkplace(job) : "";
    set("remote", wp === "Remote");
    set("hybrid", wp === "Hybrid");
    set("onsite", wp === "On-site");
    set("salary", !!job.salary);
    let posted = Date.parse(job.published || "");
    set("fresh", Number.isFinite(posted) ? Math.exp(-(Date.now() - posted) / (14 * 86400000)) : 0.3);
    let level = typeof jobLevel === "function" ? jobLevel(job) : "";
    set("senior", /Senior|Lead|Manager/.test(level));
    set("entry", /Entry|Intern/.test(level));
    set("contract", typeof jobType === "function" && jobType(job) === "Contract");
    set("company_site", /company/i.test(job.source || ""));
    set("easy_apply", !!job.easyApply);
    let words = titleWords(job.title);
    for (let w of words) x[FIXED.length + bucket(w)] += 1 / Math.sqrt(words.length);
    return x.map((v) => Math.round(v * 1000) / 1000);
  }

  // ---------- stage 1: recording examples ----------
  let dirty = false;
  function store() {
    if (!data.learn || typeof data.learn !== "object") data.learn = {};
    if (!Array.isArray(data.learn.events)) data.learn.events = [];
    return data.learn;
  }
  const keyOf = (j) => (typeof jobKey === "function" ? jobKey(j) : j.url || j.id);
  function record(job, action) {
    if (!job) return;
    let L = store(),
      k = keyOf(job);
    if (!k || L.events.some((e) => e.k === k && e.a === action)) return;
    // Hiding cancels an earlier "interested" signal for the same job, and the reverse.
    if (action === "hide") L.events = L.events.filter((e) => !(e.k === k && e.a in POSITIVE && e.a !== "interview" && e.a !== "offer"));
    if (action in POSITIVE) L.events = L.events.filter((e) => !(e.k === k && e.a === "hide"));
    L.events.push({ k, a: action, t: Date.now(), title: String(job.title || "").slice(0, 120), words: titleWords(job.title).slice(0, 8), x: features(job) });
    if (L.events.length > MAX_EVENTS) L.events = L.events.slice(-MAX_EVENTS);
    dirty = true;
  }
  function forget(job, action) {
    let L = store(),
      k = keyOf(job),
      n = L.events.length;
    L.events = L.events.filter((e) => !(e.k === k && e.a === action));
    if (L.events.length !== n) dirty = true;
  }
  // Watch saves: compare jobs and hidden jobs before and after each change. No extra clicks needed.
  let seen = null;
  function snapshot() {
    return {
      jobs: new Map((data.jobs || []).map((j) => [keyOf(j), j.status || "Saved"])),
      hidden: new Set(data.hiddenJobs || []),
    };
  }
  const live = (k) => (window.liveResults || []).find((j) => keyOf(j) === k) || (typeof liveListings !== "undefined" ? (liveListings || []).find((j) => keyOf(j) === k) : null);
  function observe() {
    let now = snapshot();
    if (seen) {
      for (let j of data.jobs || []) {
        let k = keyOf(j),
          before = seen.jobs.get(k),
          st = j.status || "Saved",
          src = live(k) || j;
        if (before === undefined) record(src, st === "Applied" ? "apply" : "save");
        if (st !== before) {
          if (st === "Applied") record(src, "apply");
          if (st === "Interview") record(src, "interview");
          if (st === "Offer") record(src, "offer");
        }
      }
      for (let k of now.hidden) if (!seen.hidden.has(k)) record(live(k) || (data.jobs || []).find((j) => keyOf(j) === k) || { url: k, title: "" }, "hide");
      for (let k of seen.hidden) if (!now.hidden.has(k)) forget({ url: k }, "hide");
    }
    seen = now;
    if (dirty) {
      dirty = false;
      train();
    }
  }
  const basePersist = window.persist;
  window.persist = function () {
    if (seen) observe();
    return basePersist.apply(this, arguments);
  };

  // ---------- stage 2: the model ----------
  const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  const dot = (w, x) => x.reduce((s, v, i) => s + v * w[i], w[DIM]);
  function examples(events) {
    return events.filter((e) => Array.isArray(e.x) && e.x.length === DIM && (e.a in POSITIVE || e.a in NEGATIVE)).map((e) => ({ x: e.x, y: e.a in POSITIVE ? 1 : 0, wt: POSITIVE[e.a] || NEGATIVE[e.a] || 1 }));
  }
  // Logistic regression by gradient descent with L2 regularization (keeps weights small, so a
  // few examples can't push the model to extremes). Classes are balanced by weighting.
  function fit(ex, { epochs = 300, rate = 0.5, l2 = 0.02 } = {}) {
    let w = new Array(DIM + 1).fill(0),
      pos = ex.filter((e) => e.y).reduce((s, e) => s + e.wt, 0),
      neg = ex.filter((e) => !e.y).reduce((s, e) => s + e.wt, 0);
    if (!pos || !neg) return null;
    let balance = (e) => e.wt * (e.y ? (pos + neg) / (2 * pos) : (pos + neg) / (2 * neg)),
      total = ex.reduce((s, e) => s + balance(e), 0);
    for (let epoch = 0; epoch < epochs; epoch++) {
      let grad = new Array(DIM + 1).fill(0);
      for (let e of ex) {
        let err = (sigmoid(dot(w, e.x)) - e.y) * balance(e);
        for (let i = 0; i < DIM; i++) grad[i] += err * e.x[i];
        grad[DIM] += err;
      }
      for (let i = 0; i < DIM; i++) w[i] -= rate * (grad[i] / total + l2 * w[i]);
      w[DIM] -= rate * (grad[DIM] / total);
    }
    return w;
  }
  // ---------- stage 3: measuring ----------
  // Leave-one-out style check on small data: train on 80%, test on the other 20%, five times over.
  function evaluate(ex) {
    if (ex.length < 2 * MIN_EACH) return null;
    let rng = 7,
      rand = () => ((rng = (rng * 16807) % 2147483647) / 2147483647),
      shuffled = ex.map((e) => [rand(), e]).sort((a, b) => a[0] - b[0]).map((p) => p[1]),
      folds = 5,
      hits = 0,
      n = 0,
      baseHits = 0,
      auc = [];
    for (let f = 0; f < folds; f++) {
      let test = shuffled.filter((_, i) => i % folds === f),
        tr = shuffled.filter((_, i) => i % folds !== f),
        w = fit(tr);
      if (!w || !test.length) continue;
      for (let e of test) {
        let p = sigmoid(dot(w, e.x));
        hits += (p >= 0.5) === !!e.y;
        // Baseline: the plain match score (skills + keywords) deciding alone.
        baseHits += ((e.x[0] + e.x[1]) / 2 >= 0.5) === !!e.y;
        n++;
      }
      // Ranking quality: how often an "interested" job is scored above a "not for me" one.
      let P = test.filter((e) => e.y).map((e) => sigmoid(dot(w, e.x))),
        N = test.filter((e) => !e.y).map((e) => sigmoid(dot(w, e.x)));
      if (P.length && N.length) auc.push(P.reduce((s, p) => s + N.filter((q) => p > q).length + N.filter((q) => p === q).length / 2, 0) / (P.length * N.length));
    }
    return n ? { accuracy: hits / n, baseline: baseHits / n, ranking: auc.length ? auc.reduce((a, b) => a + b, 0) / auc.length : null, tested: n } : null;
  }
  function train() {
    let L = store(),
      ex = examples(L.events),
      pos = ex.filter((e) => e.y).length,
      neg = ex.length - pos;
    L.counts = { positive: pos, negative: neg };
    if (pos < MIN_EACH || neg < MIN_EACH) {
      L.model = null;
      return;
    }
    L.model = { w: fit(ex).map((v) => Math.round(v * 10000) / 10000), trainedAt: Date.now(), n: ex.length, eval: evaluate(ex), dim: DIM };
  }

  // ---------- using the model ----------
  const ready = () => {
    let m = store().model;
    return m && m.dim === DIM && Array.isArray(m.w) ? m : null;
  };
  // Learned title words: which words pushed the score up, from the jobs you reacted to.
  function wordWeights(m) {
    let out = new Map();
    for (let e of store().events) for (let w of e.words || []) if (!out.has(w)) out.set(w, m.w[FIXED.length + bucket(w)]);
    return out;
  }
  function explain(job, m, x) {
    let parts = FIXED.map(([k, label], i) => ({ label, v: m.w[i] * x[i] })),
      words = titleWords(job.title);
    for (let w of words) parts.push({ label: `“${w}” in the title`, v: m.w[FIXED.length + bucket(w)] * x[FIXED.length + bucket(w)] });
    return parts.filter((p) => p.v > 0.05).sort((a, b) => b.v - a.v).slice(0, 2).map((p) => p.label);
  }
  window.personalScore = function (job) {
    let m = ready();
    if (!m) return null;
    let x = features(job),
      p = sigmoid(dot(m.w, x));
    return { p, why: explain(job, m, x) };
  };
  window.learningReady = () => !!ready();

  // "Picked for you" in the search sort menu; offered once the model is trained.
  function syncSortOption() {
    let sel = document.getElementById("sortfilter");
    if (!sel) return;
    let opt = sel.querySelector('option[value="foryou"]');
    if (!opt) {
      opt = document.createElement("option");
      opt.value = "foryou";
      opt.textContent = "Picked for you (learns from you)";
      sel.insertBefore(opt, sel.firstChild.nextSibling);
    }
    opt.hidden = opt.disabled = !ready();
    if (!ready() && sel.value === "foryou") sel.value = "match";
  }
  // Scores every result for "Picked for you" (sorted in renderJobs, js/job-search.js).
  const baseRender = window.renderJobs;
  window.renderJobs = function () {
    syncSortOption();
    let on = document.getElementById("sortfilter")?.value === "foryou" && ready();
    for (let j of window.liveResults || []) {
      let s = on ? window.personalScore(j) : null;
      // Blend: what you tend to want (70%) and how well your resume fits (30%).
      j.forYou = s ? { ...s, rank: 0.7 * s.p + 0.3 * ((j.match || 0) / 100) } : null;
    }
    return baseRender.apply(this, arguments);
  };
  const baseCard = window.jobCardHtml;
  window.jobCardHtml = function (x) {
    let html = baseCard(x),
      extra = "";
    if (x.easyApply) extra += `<span class="jc-badge jc-badge-ea">⚡ Easy Apply</span>${x.easyApply.verified ? '<span class="jc-badge jc-badge-verified">✓ Verified employer</span>' : ""}`;
    if (x.forYou && x.forYou.p >= 0.6) extra += `<span class="jc-badge jc-badge-foryou" title="${esc("Your model’s guess that you’ll want this job: " + Math.round(x.forYou.p * 100) + "%. " + (x.forYou.why.length ? "Mostly because of: " + x.forYou.why.join(", ") : ""))}">★ For you${x.forYou.why[0] ? " · " + esc(x.forYou.why[0]) : ""}</span>`;
    return extra ? html.replace('<div class="jc-badges">', '<div class="jc-badges">' + extra) : html;
  };

  // ---------- the panel in My profile ----------
  window.renderLearningPanel = function () {
    let page = document.getElementById("page-profile");
    if (!page) return;
    let box = document.getElementById("learn-panel");
    if (!box) {
      page.insertAdjacentHTML("beforeend", '<section class="card learn-panel" id="learn-panel" aria-labelledby="learn-title"></section>');
      box = document.getElementById("learn-panel");
    }
    let L = store(),
      ex = examples(L.events),
      pos = ex.filter((e) => e.y).length,
      neg = ex.length - pos,
      m = ready(),
      count = (a) => L.events.filter((e) => e.a === a).length,
      pct = (v) => (v == null ? "–" : Math.round(v * 100) + "%");
    let body;
    if (!m)
      body = `<p>Your search learns from what you do: <b>saving</b> or <b>applying</b> to a job means “more like this”, and <b>hiding</b> a job means “not for me”. Interviews and offers count most.</p>
<p class="help">Needs at least ${MIN_EACH} of each to start: ${Math.min(pos, MIN_EACH)}/${MIN_EACH} interested · ${Math.min(neg, MIN_EACH)}/${MIN_EACH} not for me.</p>`;
    else {
      let likes = FIXED.map(([k, label], i) => ({ label, w: m.w[i] })),
        words = [...wordWeights(m)].map(([w, v]) => ({ label: `“${w}” in the title`, w: v })),
        all = [...likes, ...words],
        top = all.filter((f) => f.w > 0.15).sort((a, b) => b.w - a.w).slice(0, 5),
        low = all.filter((f) => f.w < -0.15).sort((a, b) => a.w - b.w).slice(0, 5),
        e = m.eval;
      body = `<p>Your model is trained on <b>${m.n}</b> of your reactions. Choose <b>Picked for you</b> in Find roles › Sort to rank jobs by it.</p>
<div class="learn-cols"><div><h4>Pushes a job up</h4>${top.length ? `<ul>${top.map((f) => `<li>${esc(f.label)}</li>`).join("")}</ul>` : '<p class="help">Nothing strong yet.</p>'}</div>
<div><h4>Pushes a job down</h4>${low.length ? `<ul>${low.map((f) => `<li>${esc(f.label)}</li>`).join("")}</ul>` : '<p class="help">Nothing strong yet.</p>'}</div></div>
${e ? `<p class="help"><b>How well it predicts</b> (tested on reactions it didn’t learn from): right ${pct(e.accuracy)} of the time, vs ${pct(e.baseline)} for the match score alone. Ranks a job you wanted above one you hid ${pct(e.ranking)} of the time (50% = guessing).</p>` : ""}`;
    }
    box.innerHTML = `<h2 id="learn-title">How your search is learning</h2>${body}
<p class="help">${count("save")} saved · ${count("apply")} applied · ${count("interview")} interviews · ${count("offer")} offers · ${count("hide")} hidden. Learned only from your own activity and kept in your account.</p>
<div class="lb-row"><button class="btn btn-sm" id="learn-reset">Reset learning</button><a class="btn btn-sm" href="https://github.com/vr3107/the-looney-bin/blob/main/docs/LEARNING.md" target="_blank" rel="noopener">How this works ↗</a></div>`;
    document.getElementById("learn-reset").onclick = () => {
      if (!confirm("Forget everything your search has learned? Saved jobs and applications stay.")) return;
      data.learn = { events: [] };
      persist();
      window.renderLearningPanel();
      syncSortOption();
    };
  };
  // Draw the panel whenever My profile is opened.
  const baseNavigate = window.navigate;
  if (typeof baseNavigate === "function")
    window.navigate = function (page) {
      let r = baseNavigate.apply(this, arguments);
      if (page === "profile") window.renderLearningPanel();
      return r;
    };

  // Start watching once the app's data is loaded.
  seen = snapshot();
  if (store().events.length && !ready()) train();
  syncSortOption();
  window.learningInternals = { features, fit, evaluate, sigmoid, dot, examples, FIXED, DIM, bucket, train };
})();
