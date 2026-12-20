// Easy Apply: apply from The Looney Bin to jobs at companies that connected their hiring system
// (Greenhouse or Lever). Their open jobs join search results with an "Easy Apply" tag; the job's
// details get an Easy Apply button that opens a short form, prefilled from your profile, with the
// resume to send (a version tailored for the job first). Nothing is sent until you press Submit.
//
// Also: the "Easy Apply for employers" section in Account settings (connect a company) and the
// site owner's approval list.
(function () {
  const PROVIDER = { greenhouse: "Greenhouse", lever: "Lever" };
  const ERR = {
    not_available: "This company’s Easy Apply isn’t available right now. Apply on their site instead.",
    job_closed: "This job is no longer open.",
    already_applied: "You already applied to this job with Easy Apply.",
    daily_limit: "You’ve reached today’s Easy Apply limit (25 applications). Try again tomorrow.",
    company_unavailable: "This company’s connection isn’t working right now. Apply on their site instead.",
    company_busy: "The company’s hiring system is busy. Wait a minute and try again.",
    resume_required: "Choose a resume (PDF, Word, RTF or text, up to 5 MB).",
    name_required: "Enter your first and last name.",
    email_required: "Enter a valid email address.",
    send_failed: "The application couldn’t be sent. Check your answers and try again, or apply on their site.",
    encryption_not_configured: "Easy Apply isn’t switched on yet: the site owner needs to add the EMPLOYER_KEY_SECRET setting in Cloudflare.",
    invalid_board: "Enter the job board name exactly as it appears in your careers page address.",
    board_not_found: "No public job board was found with that name. Check the spelling.",
    board_unreachable: "That job board couldn’t be reached. Try again in a minute.",
    invalid_key: "That doesn’t look like an API key. Paste the whole key, with no spaces.",
    already_connected: "That job board is already connected.",
    company_required: "Enter the company name.",
    rate_limited: "Too many connections today. Try again tomorrow.",
  };
  const errText = (d) => ERR[d?.error] || (d?.detail ? `The company’s system said: ${d.detail}` : "Something went wrong. Please try again.");
  const $ = (id) => document.getElementById(id);

  // ---------- search results ----------
  let jobsCache = null;
  async function easyApplyJobs() {
    if (jobsCache && Date.now() - jobsCache.at < 5 * 60_000) return jobsCache.jobs;
    let r = await fetch("/api/easy-apply/jobs", { credentials: "same-origin" }).catch(() => null),
      d = r?.ok ? await r.json().catch(() => ({})) : {},
      jobs = Array.isArray(d.jobs) ? d.jobs.map((j) => ({ ...j, status: "Saved", added: Date.now() })) : [];
    jobsCache = { at: Date.now(), jobs };
    if (typeof feedStats === "object") feedStats["Easy Apply"] = jobs.length;
    return jobs;
  }
  const priorExtra = window.loadExtraJobSources;
  window.loadExtraJobSources = async function () {
    let [rest, mine] = await Promise.all([typeof priorExtra === "function" ? priorExtra.apply(this, arguments) : [], easyApplyJobs().catch(() => [])]);
    return [...rest, ...mine];
  };

  // ---------- details: Easy Apply button ----------
  const findJob = (id) => data.jobs.find((x) => x.id === id) || (typeof liveListings !== "undefined" ? (liveListings || []).find((x) => x.id === id) : null);
  const priorDetails = window.openDetails;
  window.openDetails = function (id) {
    priorDetails.apply(this, arguments);
    let job = findJob(id),
      actions = document.querySelector("#modalroot .modalactions");
    if (!job?.easyApply || !actions || actions.querySelector("[data-easy-apply]")) return;
    let applied = job.appliedVia === "Easy Apply" && job.appliedAt;
    actions.insertAdjacentHTML(
      "afterbegin",
      applied
        ? `<span class="tag" data-easy-apply>✓ Applied with Easy Apply ${esc(new Date(job.appliedAt).toLocaleDateString())}</span>`
        : `${job.easyApply.verified ? '<span class="ea-verified" title="The Looney Bin checked this employer: the recruiter confirmed a work email on the company’s domain, the jobs come from the company’s own hiring system, and the site owner approved it.">✓ Verified employer</span>' : ""}<button class="btn btn-primary" data-easy-apply title="Apply to ${esc(job.company)} from The Looney Bin">⚡ Easy Apply</button>`,
    );
    let b = actions.querySelector("button[data-easy-apply]");
    if (b) b.onclick = () => openEasyApply(id);
  };

  // ---------- the application form ----------
  function resumesFor(job) {
    let tracked = data.jobs.find((x) => x.id === job.id || (job.url && x.url === job.url));
    let tailored = tracked ? data.resumes.filter((r) => r.jobId === tracked.id) : [];
    let originals = data.resumes.filter((r) => !r.jobId && !r.baseResumeId);
    return [...tailored, ...originals];
  }
  function splitName(full) {
    let parts = String(full || "").trim().split(/\s+/);
    return { first: parts.slice(0, -1).join(" ") || parts[0] || "", last: parts.length > 1 ? parts[parts.length - 1] : "" };
  }
  function questionHtml(q, i) {
    let id = `ea-q${i}`,
      req = q.required ? " required" : "",
      label = `<label for="${id}">${esc(q.label)}${q.required ? " *" : ""}</label>`;
    if (q.type === "textarea") return `<div class="field">${label}<textarea id="${id}" data-q="${esc(q.name)}"${req} maxlength="5000"></textarea></div>`;
    if (q.type === "select")
      return `<div class="field">${label}<select id="${id}" data-q="${esc(q.name)}"${req}><option value="">Choose…</option>${q.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select></div>`;
    if (q.type === "multiselect")
      return `<fieldset class="field ea-multi" data-q="${esc(q.name)}" data-multi="1"${q.required ? ' data-required="1"' : ""}><legend>${esc(q.label)}${q.required ? " *" : ""}</legend>${q.options.map((o, k) => `<label><input type="checkbox" value="${esc(o.value)}" id="${id}-${k}"> ${esc(o.label)}</label>`).join("")}</fieldset>`;
    if (q.type === "file") return q.required ? `<p class="help ea-blocker" data-blocker="1">This company asks for a file upload (“${esc(q.label)}”) that Easy Apply can’t send. Apply on their site instead.</p>` : "";
    return `<div class="field">${label}<input id="${id}" data-q="${esc(q.name)}"${req} maxlength="1000"></div>`;
  }
  async function openEasyApply(id) {
    let job = findJob(id);
    if (!job?.easyApply) return;
    let root = $("modalroot");
    root.innerHTML = `<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal ea-modal"><div class="modalhead"><div><div class="eyebrow">EASY APPLY</div><h2>${esc(job.title)}</h2><div class="sub">${esc(job.company)}${job.easyApply.verified ? ' <span class="ea-verified">✓ Verified employer</span>' : ""}</div></div><button class="x" onclick="closeModal()" aria-label="Close">×</button></div><div id="ea-body"><p class="help">Loading the application…</p></div></div></div>`;
    let r = await fetch(`/api/easy-apply/form?link=${encodeURIComponent(job.easyApply.link)}&job=${encodeURIComponent(job.easyApply.job)}`, { credentials: "same-origin" }).catch(() => null),
      form = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) return ($("ea-body").innerHTML = `<p class="help">${esc(errText(form))}</p>${job.url ? `<div class="modalactions"><a class="btn btn-primary" href="${esc(job.url)}" target="_blank" rel="noopener">Apply on their site ↗</a></div>` : ""}`);
    let p = data.profile || {},
      name = splitName(p.name || window.LB_USER?.name),
      resumes = resumesFor(job),
      blockers = form.questions.some((q) => q.type === "file" && q.required);
    $("ea-body").innerHTML = `${typeof window.appliedBeforeHtml === "function" ? window.appliedBeforeHtml(job) : ""}<form id="ea-form" novalidate>
<div class="ea-grid"><div class="field"><label for="ea-first">First name *</label><input id="ea-first" required maxlength="100" autocomplete="given-name" value="${esc(name.first)}"></div>
<div class="field"><label for="ea-last">Last name${form.provider === "greenhouse" ? " *" : ""}</label><input id="ea-last" maxlength="100" autocomplete="family-name" value="${esc(name.last)}"></div>
<div class="field"><label for="ea-email">Email *</label><input id="ea-email" type="email" required maxlength="254" autocomplete="email" value="${esc(p.email || window.LB_USER?.email || "")}"></div>
<div class="field"><label for="ea-phone">Phone</label><input id="ea-phone" type="tel" maxlength="40" autocomplete="tel" value="${esc(p.phone || "")}"></div></div>
<div class="field"><label for="ea-resume">Resume to send *</label>${
      resumes.length
        ? `<select id="ea-resume">${resumes.map((x) => `<option value="${esc(x.id)}">${esc(resumeDisplayName(x))}${x.jobId ? " (tailored for this job)" : ""}</option>`).join("")}</select>`
        : '<p class="help">Add a resume in My profile first.</p>'
    }</div>
<div class="field"><label for="ea-cover">Cover letter (optional)</label><textarea id="ea-cover" maxlength="8000" placeholder="Paste a cover letter, or leave empty.">${esc(job.coverLetter || "")}</textarea></div>
${form.questions.map(questionHtml).join("")}
${form.consentRequired ? `<label class="ea-consent"><input type="checkbox" id="ea-consent"> I agree that ${esc(form.company)} may process and keep my application data. *</label>` : ""}
${form.note ? `<p class="help">${esc(form.note)}</p>` : ""}
<p class="help">Pressing Submit sends your name, contact details, resume, cover letter and answers to <b>${esc(form.company)}</b> through their ${esc(PROVIDER[form.provider] || "hiring")} system.</p>
<div id="ea-status" class="lb-status" role="status" aria-live="polite"></div>
<div class="modalactions">${form.url ? `<a class="btn" href="${esc(form.url)}" target="_blank" rel="noopener">Apply on their site ↗</a>` : ""}<button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary" id="ea-submit"${blockers || !resumes.length ? " disabled" : ""}>Submit application</button></div></form>`;
    // AI v2 (js/ai-tasks.js) may offer to draft answers from the resume.
    window.dispatchEvent(new CustomEvent("lb:easyapply-form", { detail: { job, form } }));
    $("ea-form").onsubmit = (e) => {
      e.preventDefault();
      submit(job, form);
    };
  }
  async function resumeFile(r) {
    let safe = (s) => String(s || "Resume").replace(/[^\w .()-]+/g, "").trim().slice(0, 80) || "Resume";
    if (!r.jobId && !r.baseResumeId) {
      let f = await getResumeFile(r.id).catch(() => null);
      if (f && /\.(pdf|docx|doc|rtf|txt)$/i.test(f.name || "") && f.size <= 5 * 1024 * 1024) return f;
      let blob = await makeTextDocx(await loadJSZip(), r.text || "");
      return new File([blob], safe(resumeDisplayName(r)) + ".docx", { type: blob.type });
    }
    // A tailored version: built from the original file so it keeps the same look.
    let base = data.resumes.find((x) => x.id === r.baseResumeId),
      name = safe((base ? resumeDisplayName(base) : "Resume") + " - " + (r.targetRoles || "tailored")),
      word = base ? await findOriginalDocx(base).catch(() => null) : null;
    if (word) {
      let { blob } = await exportDocxPreserving(word, r.text || "");
      return new File([blob], name + ".docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    }
    if (base?.originalType === "pdf") {
      let original = await getResumeFile(base.id).catch(() => null),
        blob = await makeResumePdf(r.text || "", original ? await pdfStyleOf(original) : {});
      return new File([blob], name + ".pdf", { type: "application/pdf" });
    }
    let blob = await makeTextDocx(await loadJSZip(), r.text || "");
    return new File([blob], name + ".docx", { type: blob.type });
  }
  async function submit(job, form) {
    let status = (t, bad) => {
        $("ea-status").textContent = t;
        $("ea-status").classList.toggle("bad", !!bad);
      },
      btn = $("ea-submit"),
      answers = {},
      missing = [];
    for (let el of document.querySelectorAll("#ea-form [data-q]")) {
      if (el.dataset.multi) {
        let vals = [...el.querySelectorAll("input:checked")].map((x) => x.value);
        if (el.dataset.required && !vals.length) missing.push(el.querySelector("legend").textContent.replace(/ \*$/, ""));
        if (vals.length) answers[el.dataset.q] = vals;
      } else {
        let v = el.value.trim();
        if (el.required && !v) missing.push(el.labels?.[0]?.textContent.replace(/ \*$/, "") || el.dataset.q);
        if (v) answers[el.dataset.q] = v;
      }
    }
    let f = { first_name: $("ea-first").value.trim(), last_name: $("ea-last").value.trim(), email: $("ea-email").value.trim(), phone: $("ea-phone").value.trim(), cover_letter_text: $("ea-cover").value.trim(), consent: !!$("ea-consent")?.checked, answers };
    if (!f.first_name) missing.unshift("First name");
    if (form.provider === "greenhouse" && !f.last_name) missing.unshift("Last name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email)) missing.unshift("Email");
    if (form.consentRequired && !f.consent) missing.push("Consent");
    if (missing.length) return status("Please fill in: " + missing.slice(0, 5).join(", ") + (missing.length > 5 ? "…" : ""), true);
    let resume = data.resumes.find((x) => x.id === $("ea-resume")?.value);
    if (!resume) return status("Choose a resume.", true);
    btn.disabled = true;
    status("Preparing your resume…");
    try {
      let file = await resumeFile(resume),
        fd = new FormData();
      if (file.size > 5 * 1024 * 1024) throw new Error("Your resume file is over 5 MB.");
      fd.append("link", job.easyApply.link);
      fd.append("job", job.easyApply.job);
      fd.append("form", JSON.stringify(f));
      fd.append("resume", file, file.name);
      status(`Sending to ${job.company}…`);
      let r = await fetch("/api/easy-apply/submit", { method: "POST", body: fd, credentials: "same-origin" }),
        d = await r.json().catch(() => ({}));
      if (!r.ok) {
        btn.disabled = d.error === "already_applied" || d.error === "job_closed";
        return status(errText(d), true);
      }
      recordApplied(job, resume);
      closeModal();
      toast(`Application sent to ${job.company}. It’s in your tracker as Applied.`);
      let tracked = data.jobs.find((x) => x.id === job.id || (job.url && x.url === job.url));
      if (tracked) window.openDetails(tracked.id);
    } catch (e) {
      btn.disabled = false;
      status(e.message || "The application couldn’t be sent.", true);
    }
  }
  // Same record as "Mark applied": status, the exact resume sent, and a snapshot of it.
  function recordApplied(found, resume) {
    let job = ensureTrackedJob(found),
      base = data.resumes.find((r) => r.id === (resume.baseResumeId || resume.id)) || resume,
      t = Date.now();
    Object.assign(job, { status: "Applied", appliedAt: t, appliedVia: "Easy Apply", appliedResumeId: resume.id, appliedResumeName: resumeDisplayName(resume), originalResumeId: base.id, appliedResumeSnapshot: resume.text || "", originalResumeSnapshot: base.text || "" });
    job.applicationHistory = [...(job.applicationHistory || []), { appliedAt: t, via: "Easy Apply", appliedResume: snapshotResume(resume), originalResume: snapshotResume(base), previousResume: null, jobTitle: job.title, company: job.company }];
    persist();
  }

})();

