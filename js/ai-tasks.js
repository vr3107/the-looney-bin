// AI v2 in the browser (docs/AI_ARCHITECTURE.md):
//   • Job details › "Deep match analysis": runs the match_analysis task (Job Intelligence + Resume
//     Intelligence → Matching Intelligence) on the server and shows what the posting really
//     requires, requirements your resume covers in other words, and must-haves still missing.
//     The match % itself is unchanged: it is the same score shown on the card.
//   • Admin › People and invites › AI (v2): who can use it, and usage by feature and model.
// Shown only when /api/ai/status says AI v2 is on for this person.
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const api = async (path, body) => {
    try {
      const r = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };
  let status = null;
  const ready = api("/api/ai/status").then((r) => (status = r.ok ? r.data : { enabled: false }));
  const AGENT = { job_intelligence: "Read the posting", resume_intelligence: "Read your resume", matching_intelligence: "Compared them" };
  const ERR = {
    daily_ai_limit: "You've used today's AI allowance. It resets at midnight UTC.",
    rate_limited: "Too many analyses at once. Try again in a minute.",
    job_too_short: "This posting has too little text to analyze.",
    not_found: "Couldn't find your resume. Add one in My profile first.",
    ai_v2_disabled: "AI analysis is switched off right now.",
  };

  function findJob(id) {
    const jobs = typeof data !== "undefined" ? data.jobs || [] : [],
      live = typeof liveListings !== "undefined" ? liveListings || [] : [];
    return jobs.find((a) => a.id === id) || live.find((a) => a.id === id) || null;
  }
  function panelHtml(t) {
    const r = t.result || {},
      req = r.requirements || {},
      sem = r.semantic || [],
      steps = (t.steps || []).map((s) => `<span class="ai2-step ai2-${esc(s.status)}" title="${esc(s.agent)} ${esc(s.agent_version)}${s.checks?.dropped ? ` · ${s.checks.dropped} unsupported claim(s) removed` : ""}">${s.status === "ok" ? "✓" : s.status === "fallback" ? "↺" : "✕"} ${esc(AGENT[s.agent] || s.agent)}${s.ms != null ? ` <i>${(s.ms / 1000).toFixed(1)}s</i>` : ""}</span>`).join("");
    if (t.status === "failed") return `<div class="ai2-box"><p class="ai2-err">${esc(ERR[t.error] || "The analysis didn't finish. Try again later.")}</p><div class="ai2-steps">${steps}</div></div>`;
    const quote = (q) => (q ? ` title="“${esc(q)}”"` : "");
    return `<div class="ai2-box">
<div class="ai2-steps">${steps}</div>
<p class="ai2-lead">${esc(r.explanation || "")}</p>
${sem.length ? `<h4>Covered in other words <small>possible matches the score counts as missing; check each</small></h4><ul class="ai2-sem">${sem.map((m, i) => `<li><b>${esc(m.requirement)}</b>${m.must_have ? ' <i class="ai2-must">must-have</i>' : ""}<span>“${esc(m.evidence)}”</span><em>${Math.round(m.similarity * 100)}% similar</em><span class="ai2-pair" data-seq="${100 + i}" data-req="${esc(m.requirement)}" data-sim="${m.similarity}" data-shown="1">Right match? <button data-pv="accepted" aria-label="Right match">✓</button><button data-pv="rejected" aria-label="Wrong match">✗</button></span></li>`).join("")}</ul>` : ""}
${r.missing_must_haves?.length ? `<h4>Must-haves with no evidence</h4><div class="m-chips">${r.missing_must_haves.map((s) => `<span class="m-chip m-miss">${esc(s)}</span>`).join("")}</div>` : ""}
${req.must_have?.length ? `<h4>What the posting requires <small>hover for the posting's words</small></h4><div class="m-chips">${req.must_have.map((m) => `<span class="m-chip"${quote(m.quote)}>${esc(m.skill)}</span>`).join("")}</div>` : ""}
${req.nice_to_have?.length ? `<h4>Nice to have</h4><div class="m-chips">${req.nice_to_have.map((m) => `<span class="m-chip m-weak"${quote(m.quote)}>${esc(m.skill)}</span>`).join("")}</div>` : ""}
${req.responsibilities?.length ? `<h4>Main responsibilities</h4><ul class="ai2-resp">${req.responsibilities.map((x) => `<li${quote(x.quote)}>${esc(x.text)}</li>`).join("")}</ul>` : ""}
<p class="ai2-meta">${[req.seniority && req.seniority !== "unknown" ? `Level: ${esc(req.seniority)}` : "", req.years_required ? `Asks for ${esc(req.years_required)}+ years` : "", r.resume_profile?.years_total ? `your resume shows about ${esc(r.resume_profile.years_total)}` : "", r.resume?.name ? `Resume: ${esc(r.resume.name)}` : ""].filter(Boolean).join(" · ")}</p>
${status?.mode && r.near_misses?.length ? `<details class="ai2-near"><summary>Admin: closest pairs below the ${Math.round((r.threshold || 0) * 100)}% bar</summary><ul>${r.near_misses.map((m, i) => `<li>${Math.round(m.similarity * 100)}% · <b>${esc(m.requirement)}</b> ↔ “${esc(m.evidence)}” <span class="ai2-pair" data-seq="${200 + i}" data-req="${esc(m.requirement)}" data-sim="${m.similarity}" data-shown="0"><button data-pv="accepted" aria-label="Right match">✓</button><button data-pv="rejected" aria-label="Wrong match">✗</button></span></li>`).join("")}</ul></details>` : ""}
${r.resume_profile?.ambiguities?.length ? `<p class="ai2-meta">Worth fixing in your resume: ${r.resume_profile.ambiguities.map(esc).join("; ")}</p>` : ""}
<div class="ai2-fb" data-task="${esc(t.id)}">Was this useful? <button data-v="accepted" aria-label="Yes">👍</button><button data-v="rejected" aria-label="No">👎</button></div>
<p class="ai2-note">AI-read, then checked: anything it said that isn't in the posting or your resume was removed. The match % above doesn't change.</p></div>`;
  }
  async function run(box, job) {
    const btn = box.querySelector(".ai2-run"),
      out = box.querySelector(".ai2-out");
    btn.disabled = true;
    btn.textContent = "Analyzing… (about 10 seconds)";
    const resume = typeof jobResume === "function" ? jobResume(job) : null;
    const saved = (typeof data !== "undefined" ? data.jobs || [] : []).some((j) => j.id === job.id);
    let r = await api("/api/ai/tasks", { type: "match_analysis", wait: 20, input: { job_id: saved ? job.id : undefined, job: { title: job.title, company: job.company, location: job.location, url: job.url, description: job.description }, resume_id: resume?.id } });
    let t = r.data.task;
    for (let i = 0; r.status === 202 && t && i < 20 && !["done", "failed"].includes(t.status); i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const g = await api(`/api/ai/tasks/${encodeURIComponent(t.id)}`);
      if (g.ok) t = g.data.task;
    }
    btn.disabled = false;
    btn.textContent = "Run again";
    out.innerHTML = t ? panelHtml(t) : `<div class="ai2-box"><p class="ai2-err">${esc(ERR[r.data.error] || "Couldn't start the analysis. Try again.")}</p></div>`;
  }
  // Job details: add the button under the match score.
  async function decorate(id) {
    await ready;
    if (!status?.enabled) return;
    const job = findJob(id),
      head = document.querySelector("#modalroot .match-score-head");
    if (!job || !head || document.querySelector("#modalroot .ai2")) return;
    head.insertAdjacentHTML("afterend", `<div class="ai2" data-job="${esc(job.id)}"><button type="button" class="btn ai2-run">✦ Deep match analysis <span class="ai2-beta">beta</span></button><small>AI reads the posting and your resume, then finds requirements you cover in other words. Uses 2–3 of your daily AI calls.</small><div class="ai2-out"></div></div>`);
    const box = document.querySelector("#modalroot .ai2");
    box.querySelector(".ai2-run").onclick = () => run(box, job);
    box.addEventListener("click", async (e) => {
      // ✓/✗ on a semantic pair: labels for tuning the similarity bar (Python lab).
      const pv = e.target.closest(".ai2-pair [data-pv]");
      if (pv) {
        const p = pv.closest(".ai2-pair"),
          task = box.querySelector(".ai2-fb")?.dataset.task;
        if (task) await api(`/api/ai/tasks/${encodeURIComponent(task)}/feedback`, { verdict: pv.dataset.pv, seq: Number(p.dataset.seq), detail: { kind: "pair", requirement: p.dataset.req, similarity: Number(p.dataset.sim), shown: p.dataset.shown === "1" } });
        p.textContent = pv.dataset.pv === "accepted" ? "✓ noted" : "✗ noted";
        return;
      }
      const b = e.target.closest(".ai2-fb [data-v]");
      if (!b) return;
      const wrap = b.closest(".ai2-fb");
      await api(`/api/ai/tasks/${encodeURIComponent(wrap.dataset.task)}/feedback`, { verdict: b.dataset.v });
      wrap.textContent = "Thanks — noted.";
    });
  }
  if (typeof window.openDetails === "function") {
    const base = window.openDetails;
    window.openDetails = function (id, ...rest) {
      const r = base.call(this, id, ...rest);
      decorate(id);
      return r;
    };
  }

  // ---- Admin › People and invites › AI (v2)
  async function adminLoad(box) {
    const [f, u] = await Promise.all([api("/api/ai/admin/flags"), api("/api/ai/admin/usage?days=7")]);
    if (!f.ok) return (box.innerHTML = '<p class="help">Couldn’t load AI settings.</p>');
    const fl = f.data.flags,
      us = u.data || {},
      tasks = (us.tasks || []).map((t) => `${esc(t.type)} ${esc(t.status)}: ${t.n}`).join(" · ") || "none yet",
      check = us.tailor_check?.edits ? `${us.tailor_check.flagged} of ${us.tailor_check.edits} tailoring edits (${Math.round((100 * us.tailor_check.flagged) / us.tailor_check.edits)}%)` : "no tailoring yet";
    box.innerHTML = `<div class="lb-row"><label class="help" style="flex:1">Who can use AI v2 (deep match analysis)<br><select id="ai2-mode"><option value="off">Off for everyone</option><option value="owner">Owners and admins only</option><option value="on">Everyone (job seekers)</option></select></label><button class="btn btn-sm" id="ai2-save">Save</button></div>
<p class="help">Takes effect within a minute; no deploy needed. Last 7 days — tasks: ${tasks}. Server claim check (report only) would flag ${check}.</p>
<p class="help"><a href="/api/ai/admin/export" download>Download labelled match pairs</a> (similarity and your ✓/✗ only, no resume text) for the Python lab in <code>lab/</code>, which picks the best similarity bar.</p>
${(us.usage || []).length ? `<table class="ai2-table"><thead><tr><th>Feature</th><th>Model</th><th>Calls</th><th>Failed</th><th>p50</th><th>p95</th><th>Tokens in/out</th></tr></thead><tbody>${us.usage.map((g) => `<tr><td>${esc(g.feature)}</td><td>${esc(g.provider === "groq" ? "Groq " : "")}${esc(String(g.model).replace(/^@cf\//, ""))}</td><td>${g.calls}</td><td>${g.failed}</td><td>${(g.p50_ms / 1000).toFixed(1)}s</td><td>${(g.p95_ms / 1000).toFixed(1)}s</td><td>${g.input_tokens || "–"} / ${g.output_tokens || "–"}</td></tr>`).join("")}</tbody></table>` : '<p class="help">No AI calls recorded yet.</p>'}`;
    box.querySelector("#ai2-mode").value = fl.v2 === "shadow" ? "off" : fl.v2;
    box.querySelector("#ai2-save").onclick = async (e) => {
      const r = await api("/api/ai/admin/flags", { v2: box.querySelector("#ai2-mode").value });
      e.target.textContent = r.ok ? "Saved ✓" : "Failed";
      setTimeout(() => (e.target.textContent = "Save"), 1500);
    };
  }
  new MutationObserver(() => {
    const anchor = document.getElementById("lb-employers-admin");
    if (!anchor || document.getElementById("lb-ai2-admin")) return;
    const sec = document.createElement("div");
    sec.className = "lb-sec";
    sec.innerHTML = '<h3>AI (v2)</h3><div id="lb-ai2-admin" class="lb-list"><p class="help">Loading…</p></div>';
    anchor.closest(".lb-sec").after(sec);
    adminLoad(sec.querySelector("#lb-ai2-admin"));
  }).observe(document.body, { childList: true, subtree: true });
})();

// ---- Release 3: tailoring proposals, Easy Apply drafts, career advice
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const api = async (path, body) => {
    try {
      const r = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };
  const ERR = {
    daily_ai_limit: "You've used today's AI allowance. It resets at midnight UTC.",
    rate_limited: "Too many AI requests at once. Try again in a minute.",
    timed_out: "That took too long and was stopped. Try again; it is usually faster the second time.",
    job_must_be_saved: "Save this job first, so the tailored version can be kept with it.",
    not_enough_saved_jobs: "Save at least two jobs (with their descriptions) first.",
    not_found: "Couldn't find your resume. Add one in My profile first.",
    ai_v2_disabled: "AI features are switched off right now.",
    validation_failed: "Not saved: the text adds something your resume doesn't show.",
  };
  let status = null;
  const ready = api("/api/ai/status").then((r) => (status = r.ok ? r.data : { enabled: false }));
  // Starts a task and waits for it (polling after the first 20 seconds).
  const WAIT = { tailor_for_job: 170, career_advice: 75, application_draft: 40 };
  async function runTask(type, input) {
    const r = await api("/api/ai/tasks", { type, input, wait: WAIT[type] || 20 });
    let t = r.data.task;
    for (let i = 0; r.status === 202 && t && i < 40 && !["done", "failed", "needs_approval"].includes(t.status); i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const g = await api(`/api/ai/tasks/${encodeURIComponent(t.id)}`);
      if (g.ok) t = g.data.task;
    }
    return t || { status: "failed", error: r.data.error };
  }
  const originalResumeId = (r) => (r ? r.baseResumeId || r.id : undefined);

  // Tailoring proposal, inside the deep match panel of a saved job.
  function proposalHtml(t) {
    const r = t.result || {};
    if (t.status === "failed" || !r.edits) return `<p class="ai2-err">${esc(ERR[t.error] || (t.status === "running" ? "Still working. Close this and run it again in a minute." : "No tailored version this time. The Tailor resume screen still works."))}</p>`;
    if (!r.edits.length) return `<p class="ai2-lead">No safe changes to suggest for this job.${r.dropped?.length ? ` ${r.dropped.length} suggestion${r.dropped.length === 1 ? " was" : "s were"} removed because they added things your resume doesn't show.` : ""}</p>`;
    const why = [...new Set((r.dropped || []).map((d) => d.reason))];
    return `<div class="ai2-prop" data-task="${esc(t.id)}">
<p class="ai2-lead">${esc(r.overview)}</p>
<p class="ai2-meta">Match ${esc(r.before_score)}% → <b>${esc(r.after_score)}%</b> with every change below. ${r.dropped?.length ? `${r.dropped.length} other suggestion${r.dropped.length === 1 ? " was" : "s were"} removed: ${esc(why.join("; "))}.` : ""}</p>
<ol class="ai2-edits">${r.edits
      .map(
        (e, i) => `<li><label class="ai2-keep"><input type="checkbox" data-i="${i}" checked> Keep</label>
${e.op === "delete" ? `<del>${esc(e.original)}</del><small>Remove this line</small>` : `${e.op === "replace" ? `<del>${esc(e.original)}</del>` : `<small>New line after: ${esc(e.original)}</small>`}<textarea data-t="${i}" rows="2" maxlength="600">${esc(e.text)}</textarea>`}
${e.reason ? `<small>${esc(e.reason)}</small>` : ""}</li>`,
      )
      .join("")}</ol>
<button type="button" class="btn btn-primary ai2-approve">Save tailored version with this job</button><span class="ai2-msg" role="status"></span>
<p class="ai2-note">Only the changes you keep are saved, as a separate tailored version; your original resume doesn't change. Anything you type is checked again before saving.</p></div>`;
  }
  async function approve(box) {
    const p = box.querySelector(".ai2-prop"),
      msg = p.querySelector(".ai2-msg"),
      accept = [...p.querySelectorAll("[data-i]")].filter((c) => c.checked).map((c) => Number(c.dataset.i)),
      edits = {};
    for (const ta of p.querySelectorAll("[data-t]")) if (ta.value !== ta.defaultValue && accept.includes(Number(ta.dataset.t))) edits[ta.dataset.t] = ta.value;
    if (!accept.length) return (msg.textContent = "Keep at least one change.");
    msg.textContent = "Saving…";
    const r = await api(`/api/ai/tasks/${encodeURIComponent(p.dataset.task)}/approve`, { accept, edits });
    msg.textContent = r.ok ? `Saved: match ${r.data.saved?.match_before}% → ${r.data.saved?.match_after}%. Choose Load latest (or reload), then open Tailor resume to review or download it.` : r.data.message || ERR[r.data.error] || "Couldn't save. Try again.";
    if (r.ok) p.querySelector(".ai2-approve").disabled = true;
  }
  new MutationObserver(async () => {
    const out = document.querySelector("#modalroot .ai2 .ai2-box");
    if (!out || out.querySelector(".ai2-tailor") || out.dataset.r3) return;
    out.dataset.r3 = "1";
    const head = document.querySelector("#modalroot .ai2");
    const fb = out.querySelector(".ai2-fb");
    if (!fb) return;
    fb.insertAdjacentHTML("beforebegin", `<div class="ai2-tailor"><h4>Tailor for this job <small>AI drafts changes; you choose what to keep</small></h4><button type="button" class="btn ai2-draft">✦ Draft a tailored version</button><div class="ai2-tout"></div></div>`);
    head.querySelector(".ai2-draft").onclick = async (e) => {
      const btn = e.target,
        tout = head.querySelector(".ai2-tout");
      const jobs = typeof data !== "undefined" ? data.jobs || [] : [],
        job = jobs.find((j) => j.id === head.dataset.job) || null;
      if (!job) return (tout.innerHTML = `<p class="ai2-err">${ERR.job_must_be_saved}</p>`);
      btn.disabled = true;
      btn.textContent = "Drafting every bullet… (up to 2 minutes)";
      const resume = typeof jobResume === "function" ? jobResume(job) : null,
        base = resume?.baseResumeId ? (data.resumes || []).find((x) => x.id === resume.baseResumeId) : resume;
      const t = await runTask("tailor_for_job", { job_id: job.id, resume_id: originalResumeId(base) });
      btn.disabled = false;
      btn.textContent = "Draft again";
      tout.innerHTML = proposalHtml(t);
      tout.querySelector(".ai2-approve")?.addEventListener("click", () => approve(tout));
    };
  }).observe(document.body, { childList: true, subtree: true });

  // Easy Apply: draft answers from the resume.
  window.addEventListener("lb:easyapply-form", async (e) => {
    await ready;
    if (!status?.enabled) return;
    const { job, form } = e.detail,
      host = document.getElementById("ea-form");
    if (!host || !form.questions.some((q) => ["text", "textarea", "select"].includes(q.type))) return;
    const first = host.querySelector("[data-q]")?.closest(".field, fieldset") || host.querySelector("#ea-status");
    first.insertAdjacentHTML("beforebegin", `<div class="ai2-ea"><button type="button" class="btn ai2-ea-run">✦ Draft answers from my resume</button><small>AI fills what your resume supports and marks what only you can answer. Check every answer before you submit.</small></div>`);
    host.querySelector(".ai2-ea-run").onclick = async (ev) => {
      const btn = ev.target;
      btn.disabled = true;
      btn.textContent = "Drafting…";
      host.querySelectorAll(".ai2-ea-note").forEach((n) => n.remove());
      const t = await runTask("application_draft", { job: { title: job.title, company: job.company, description: job.description || "" }, resume_id: host.querySelector("#ea-resume")?.value, form: { questions: form.questions } });
      btn.disabled = false;
      btn.textContent = "Draft again";
      const r = t.result;
      if (!r) return btn.insertAdjacentHTML("afterend", `<span class="ai2-ea-note ai2-err"> ${esc(ERR[t.error] || "Couldn't draft answers.")}</span>`);
      const note = (el, html, cls) => (el?.closest(".field, fieldset") || el)?.insertAdjacentHTML("beforeend", `<small class="ai2-ea-note ${cls}">${html}</small>`);
      for (const a of r.answers) {
        const el = host.querySelector(`[data-q="${CSS.escape(a.name)}"]`);
        if (!el) continue;
        if (!el.value) el.value = a.value;
        note(el, `AI draft from your resume: “${esc(a.quote)}”. Check it.`, "ai2-ea-ok");
      }
      for (const n of r.needs_user) note(host.querySelector(`[data-q="${CSS.escape(n.name)}"]`), `Answer this yourself: ${esc(n.reason)}.`, "ai2-ea-you");
    };
  });

  // My profile: what to learn next.
  new MutationObserver(async () => {
    const learn = document.getElementById("learn-panel");
    if (!learn || document.getElementById("ai2-career")) return;
    await ready;
    if (!status?.enabled || document.getElementById("ai2-career")) return;
    learn.insertAdjacentHTML("afterend", `<section class="card ai2-career" id="ai2-career"><h3>What should I learn next? <span class="ai2-beta">AI</span></h3><p class="help">Looks at the jobs you've saved, counts which skills they ask for that your resume doesn't show, and suggests what to learn first and how to prepare.</p><div class="lb-row"><input id="ai2-q" maxlength="500" placeholder="Optional: ask something specific, e.g. how do I move into ML engineering?"><button type="button" class="btn btn-primary" id="ai2-go">Get advice</button></div><div id="ai2-cout"></div></section>`);
    document.getElementById("ai2-go").onclick = async (e) => {
      const out = document.getElementById("ai2-cout");
      e.target.disabled = true;
      e.target.textContent = "Thinking…";
      const t = await runTask("career_advice", { question: document.getElementById("ai2-q").value.trim() });
      e.target.disabled = false;
      e.target.textContent = "Ask again";
      const r = t.result;
      if (!r) return (out.innerHTML = `<p class="ai2-err">${esc(ERR[t.error] || "Couldn't get advice right now.")}</p>`);
      out.innerHTML = `<p class="ai2-lead">${esc(r.summary)}</p>
${r.priorities.length ? `<h4>Learn first</h4><ol class="ai2-resp">${r.priorities.map((p) => `<li><b>${esc(p.skill)}</b> <small>${p.jobs} of ${r.jobs_considered} saved jobs${p.must ? `, must-have in ${p.must}` : ""}</small>${p.why ? `<br>${esc(p.why)}` : ""}${p.how ? `<br><i>How:</i> ${esc(p.how)}` : ""}</li>`).join("")}</ol>` : ""}
${r.strengths?.length ? `<h4>Already strong</h4><div class="m-chips">${r.strengths.map((s) => `<span class="m-chip m-good">${esc(s.skill)} <i>${s.jobs}</i></span>`).join("")}</div>` : ""}
${r.interview_questions?.length ? `<h4>Practice these interview questions</h4><ul class="ai2-resp">${r.interview_questions.map((q) => `<li>${esc(q.question)}${q.why ? ` <small>(${esc(q.why)})</small>` : ""}</li>`).join("")}</ul>` : ""}
<p class="ai2-note">Skill counts come from your saved jobs and resume; the AI only explains and orders them.</p>`;
    };
  }).observe(document.body, { childList: true, subtree: true });
})();
