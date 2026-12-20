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
${sem.length ? `<h4>Covered in other words <small>possible matches the score counts as missing; check each</small></h4><ul class="ai2-sem">${sem.map((m) => `<li><b>${esc(m.requirement)}</b>${m.must_have ? ' <i class="ai2-must">must-have</i>' : ""}<span>“${esc(m.evidence)}”</span><em>${Math.round(m.similarity * 100)}% similar</em></li>`).join("")}</ul>` : ""}
${r.missing_must_haves?.length ? `<h4>Must-haves with no evidence</h4><div class="m-chips">${r.missing_must_haves.map((s) => `<span class="m-chip m-miss">${esc(s)}</span>`).join("")}</div>` : ""}
${req.must_have?.length ? `<h4>What the posting requires <small>hover for the posting's words</small></h4><div class="m-chips">${req.must_have.map((m) => `<span class="m-chip"${quote(m.quote)}>${esc(m.skill)}</span>`).join("")}</div>` : ""}
${req.nice_to_have?.length ? `<h4>Nice to have</h4><div class="m-chips">${req.nice_to_have.map((m) => `<span class="m-chip m-weak"${quote(m.quote)}>${esc(m.skill)}</span>`).join("")}</div>` : ""}
${req.responsibilities?.length ? `<h4>Main responsibilities</h4><ul class="ai2-resp">${req.responsibilities.map((x) => `<li${quote(x.quote)}>${esc(x.text)}</li>`).join("")}</ul>` : ""}
<p class="ai2-meta">${[req.seniority && req.seniority !== "unknown" ? `Level: ${esc(req.seniority)}` : "", req.years_required ? `Asks for ${esc(req.years_required)}+ years` : "", r.resume_profile?.years_total ? `your resume shows about ${esc(r.resume_profile.years_total)}` : "", r.resume?.name ? `Resume: ${esc(r.resume.name)}` : ""].filter(Boolean).join(" · ")}</p>
${status?.mode && r.near_misses?.length ? `<details class="ai2-near"><summary>Admin: closest pairs below the ${Math.round((r.threshold || 0) * 100)}% bar</summary><ul>${r.near_misses.map((m) => `<li>${Math.round(m.similarity * 100)}% · <b>${esc(m.requirement)}</b> ↔ “${esc(m.evidence)}”</li>`).join("")}</ul></details>` : ""}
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
    head.insertAdjacentHTML("afterend", `<div class="ai2"><button type="button" class="btn ai2-run">✦ Deep match analysis <span class="ai2-beta">beta</span></button><small>AI reads the posting and your resume, then finds requirements you cover in other words. Uses 2–3 of your daily AI calls.</small><div class="ai2-out"></div></div>`);
    const box = document.querySelector("#modalroot .ai2");
    box.querySelector(".ai2-run").onclick = () => run(box, job);
    box.addEventListener("click", async (e) => {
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
