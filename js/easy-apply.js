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
        : `<button class="btn btn-primary" data-easy-apply title="Apply to ${esc(job.company)} from The Looney Bin">⚡ Easy Apply</button>`,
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
    root.innerHTML = `<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal ea-modal"><div class="modalhead"><div><div class="eyebrow">EASY APPLY</div><h2>${esc(job.title)}</h2><div class="sub">${esc(job.company)}</div></div><button class="x" onclick="closeModal()" aria-label="Close">×</button></div><div id="ea-body"><p class="help">Loading the application…</p></div></div></div>`;
    let r = await fetch(`/api/easy-apply/form?link=${encodeURIComponent(job.easyApply.link)}&job=${encodeURIComponent(job.easyApply.job)}`, { credentials: "same-origin" }).catch(() => null),
      form = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) return ($("ea-body").innerHTML = `<p class="help">${esc(errText(form))}</p>${job.url ? `<div class="modalactions"><a class="btn btn-primary" href="${esc(job.url)}" target="_blank" rel="noopener">Apply on their site ↗</a></div>` : ""}`);
    let p = data.profile || {},
      name = splitName(p.name || window.LB_USER?.name),
      resumes = resumesFor(job),
      blockers = form.questions.some((q) => q.type === "file" && q.required);
    $("ea-body").innerHTML = `<form id="ea-form" novalidate>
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

  // ---------- employers: connect a company (Account settings) ----------
  const STATUS = { pending: "Waiting for approval", approved: "Live", paused: "Paused" };
  const STEPS = {
    greenhouse: {
      steps: ["In Greenhouse, open <b>Configure</b> (the gear icon) › <b>Dev Center</b> › <b>API Credential Management</b>.", "Choose <b>Create new API key</b>. Set the API type to <b>Job board</b> and name it “The Looney Bin”.", "Copy the key and paste it below."],
      who: "Anyone in Greenhouse who can manage job board API credentials can do this.",
      help: "https://support.greenhouse.io/hc/en-us/articles/13446638483355",
    },
    lever: {
      steps: ["In Lever, open <b>Settings</b> › <b>Integrations and API</b> › <b>API Credentials</b>.", "Choose <b>Generate New Key</b>. Under permissions, tick only <b>Read posting</b>, <b>Read posting apply form</b> and <b>Apply to posting</b>.", "Copy the key and paste it below."],
      who: "Only a Lever Super Admin can create keys.",
      help: "https://help.lever.co/hc/en-us/articles/20087297592477",
    },
  };
  const plain = (h) => h.replace(/<[^>]+>/g, "");
  function linkRow(l, admin) {
    return `<div data-link="${esc(l.id)}"><span><b>${esc(l.company)}</b> <span class="help">${esc(l.providerName)} · ${esc(l.board)}</span><br><span class="help">${esc(STATUS[l.status] || l.status)} · ${l.applications} application${l.applications === 1 ? "" : "s"} sent${admin && l.ownerEmail ? " · added by " + esc(l.ownerEmail) : ""}${l.contact ? " · " + esc(l.contact) : ""}</span>${l.lastError ? `<br><span class="help bad">${esc(l.lastError)}</span>` : ""}</span><span class="lb-row">${
      admin && l.status !== "approved" ? `<button class="btn btn-sm btn-primary" data-act="${l.status === "pending" ? "approve" : "resume"}">${l.status === "pending" ? "Approve" : "Resume"}</button>` : ""
    }${l.status === "approved" ? '<button class="btn btn-sm" data-act="pause">Pause</button>' : ""}${!admin || l.lastError ? '<button class="btn btn-sm" data-act="key">New key</button>' : ""}<button class="btn btn-sm" data-act="remove">Remove</button></span></div>`;
  }
  async function api(method, body, q = "") {
    let r = await fetch("/api/employers" + q, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    return { ok: !!r?.ok, data: r ? await r.json().catch(() => ({})) : {} };
  }
  function wireRows(box, reload, say) {
    for (let row of box.querySelectorAll("[data-link]"))
      for (let b of row.querySelectorAll("[data-act]"))
        b.onclick = async () => {
          let id = row.dataset.link,
            act = b.dataset.act,
            res;
          if (act === "remove") {
            if (!confirm("Remove this company connection? Its jobs stop showing Easy Apply.")) return;
            res = await api("DELETE", null, "?id=" + encodeURIComponent(id));
          } else if (act === "key") {
            let key = prompt("Paste the new API key:");
            if (!key) return;
            res = await api("POST", { action: "key", id, key: key.trim() });
          } else res = await api("POST", { action: act, id });
          say(res.ok ? "Saved." : errText(res.data), !res.ok);
          reload();
        };
  }
  window.renderEmployerSettings = async function (box, say) {
    if (!box) return;
    let res = await api("GET");
    if (!res.ok) return (box.innerHTML = '<p class="help">Couldn’t load company connections.</p>');
    let d = res.data,
      mine = d.links.filter((l) => l.contact !== undefined && (!d.admin || l.ownerEmail === window.LB_USER?.email));
    box.innerHTML = `<p class="help">Recruiting for a company that uses Greenhouse or Lever? Connect it so job seekers here can apply to your open jobs in one step. Applications go straight into your hiring system. The key is stored encrypted, is used only to send applications, and new connections are checked before they go live.</p>
${d.ready ? "" : `<p class="help bad">${esc(ERR.encryption_not_configured)}</p>`}
<div class="lb-list" id="ea-links">${mine.length ? mine.map((l) => linkRow(l, false)).join("") : '<p class="help">No companies connected.</p>'}</div>
<div class="ea-connect"${d.ready ? "" : " hidden"}><button type="button" class="btn btn-sm btn-primary" id="ea-connect-open" aria-expanded="false" aria-controls="ea-connect-form">Connect a company</button>
<div id="ea-connect-form" hidden><ol class="ea-steps">
<li><b>Your careers page</b><p class="help">Paste your careers page address, or a link to any one of your jobs.</p>
<div class="lb-row"><input id="ea-url" type="url" inputmode="url" placeholder="e.g. careers.acme.com or boards.greenhouse.io/acme" maxlength="500" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-sm" id="ea-find">Find</button></div>
<div id="ea-found" role="status" aria-live="polite"></div>
<button type="button" class="textlink" id="ea-manual-open">Enter the details by hand instead</button>
<div id="ea-manual" hidden><div class="lb-row"><select id="ea-prov" aria-label="Hiring system">${Object.entries(d.providers).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("")}</select><input id="ea-board" placeholder="Job board token" maxlength="80" autocomplete="off" spellcheck="false" aria-label="Job board name"><button type="button" class="btn btn-sm" id="ea-manual-go">Continue</button></div><p class="help" id="ea-board-help">${esc(d.providers.greenhouse.boardHelp)}</p></div></li>
<li id="ea-step-key" hidden><b>Create an apply-only key</b><ol class="help" id="ea-key-steps"></ol><p class="help" id="ea-key-who"></p><div class="lb-row"><a class="btn btn-sm" id="ea-key-help" target="_blank" rel="noopener">Step-by-step guide ↗</a><button type="button" class="btn btn-sm" id="ea-copy-steps">Copy steps to send to your admin</button></div></li>
<li id="ea-step-paste" hidden><b>Paste the key and connect</b>
<div class="lb-row"><input id="ea-co" placeholder="Company name" maxlength="80" aria-label="Company name"></div>
<div class="lb-row"><input id="ea-key" type="password" placeholder="Paste the API key" maxlength="300" autocomplete="off" spellcheck="false" aria-label="API key"><button type="button" class="btn btn-sm" id="ea-key-show">Show</button></div>
<div class="lb-row"><input id="ea-contact" placeholder="Your work email (optional, helps approval)" maxlength="200" aria-label="Your work email"><button class="btn btn-sm btn-primary" id="ea-link-add">Connect</button></div>
<p class="help">The key is encrypted and can only send applications. You can replace or remove it any time.</p></li></ol></div></div>
${d.admin ? '<p class="help">To bring a recruiter on, create an invite “For a recruiter” in Admin: people and invites. Their link opens this setup right after they sign up.</p>' : ""}`;
    let open = $("ea-connect-open"),
      chosen = null;
    if (!open) return wireRows($("ea-links"), () => window.renderEmployerSettings(box, say), say);
    open.onclick = () => {
      let form = $("ea-connect-form");
      form.hidden = !form.hidden;
      open.setAttribute("aria-expanded", String(!form.hidden));
      if (!form.hidden) $("ea-url").focus();
    };
    const choose = (f) => {
      chosen = f;
      let st = STEPS[f.provider];
      $("ea-found").innerHTML = `<div class="ea-card">✓ <b>${esc(f.company)}</b> · ${esc(f.providerName)} job board <code>${esc(f.board)}</code> · ${f.openJobs} open job${f.openJobs === 1 ? "" : "s"}</div>`;
      $("ea-key-steps").innerHTML = st.steps.map((x) => `<li>${x}</li>`).join("");
      $("ea-key-who").textContent = st.who;
      $("ea-key-help").href = st.help;
      $("ea-co").value = f.company;
      $("ea-step-key").hidden = $("ea-step-paste").hidden = false;
      $("ea-manual").hidden = true;
      $("ea-key").focus();
    };
    const detect = async (url) => {
      let btn = $("ea-find");
      btn.disabled = true;
      $("ea-found").innerHTML = '<p class="help">Looking for your job board…</p>';
      let r = await api("POST", { action: "detect", url });
      btn.disabled = false;
      chosen = null;
      $("ea-step-key").hidden = $("ea-step-paste").hidden = true;
      let f = r.data?.found;
      if (!r.ok) return ($("ea-found").innerHTML = `<p class="help bad">${esc(r.data?.error === "page_unreachable" ? "That page couldn’t be opened. Check the address, or enter the details by hand." : errText(r.data))}</p>`);
      if (!f) return ($("ea-found").innerHTML = '<p class="help bad">No Greenhouse or Lever job board was found on that page. Try a link to one of your jobs, or enter the details by hand.</p>');
      if (f.unsupported) return ($("ea-found").innerHTML = `<p class="help bad">Your jobs are on ${esc(f.unsupported)}. Easy Apply works with Greenhouse and Lever for now.</p>`);
      if (f.taken) return ($("ea-found").innerHTML = `<p class="help bad">${esc(f.company)}’s ${esc(f.providerName)} board is already connected. Ask the site owner if you need to change who manages it.</p>`);
      choose(f);
    };
    $("ea-find").onclick = () => $("ea-url").value.trim() && detect($("ea-url").value.trim());
    $("ea-url").onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), $("ea-find").click());
    $("ea-url").onpaste = () => setTimeout(() => $("ea-url").value.trim() && $("ea-find").click(), 0);
    $("ea-manual-open").onclick = () => ($("ea-manual").hidden = !$("ea-manual").hidden);
    $("ea-prov").onchange = () => {
      $("ea-board").placeholder = d.providers[$("ea-prov").value].boardLabel;
      $("ea-board-help").textContent = d.providers[$("ea-prov").value].boardHelp;
    };
    $("ea-manual-go").onclick = () => {
      let board = $("ea-board").value.trim().replace(/^.*\//, "");
      if (board) detect(($("ea-prov").value === "lever" ? "https://jobs.lever.co/" : "https://boards.greenhouse.io/") + board);
    };
    $("ea-key-show").onclick = () => {
      let k = $("ea-key"),
        showing = k.type === "text";
      k.type = showing ? "password" : "text";
      $("ea-key-show").textContent = showing ? "Show" : "Hide";
    };
    $("ea-copy-steps").onclick = async () => {
      if (!chosen) return;
      let st = STEPS[chosen.provider],
        text = `Please create an API key for The Looney Bin Easy Apply (${chosen.providerName}):\n\n${st.steps.slice(0, 2).map((x, i) => `${i + 1}. ${plain(x)}`).join("\n")}\n3. Send me the key privately (not by group chat).\n\n${st.who} Guide: ${st.help}`;
      try {
        await navigator.clipboard.writeText(text);
        say("Steps copied. Paste them into a message to whoever manages " + chosen.providerName + ".");
      } catch {
        say("Couldn’t copy. Use the step-by-step guide link instead.", true);
      }
    };
    $("ea-link-add").onclick = async () => {
      if (!chosen) return say("Find your job board first.", true);
      let add = $("ea-link-add");
      add.disabled = true;
      let r = await api("POST", { company: $("ea-co").value, provider: chosen.provider, board: chosen.board, key: $("ea-key").value, contact: $("ea-contact").value });
      add.disabled = false;
      if (!r.ok) return say(errText(r.data), true);
      $("ea-key").value = "";
      let n = `${r.data.openJobs} open job${r.data.openJobs === 1 ? "" : "s"}`;
      say(r.data.status === "approved" ? `Connected: ${n} now offer${r.data.openJobs === 1 ? "s" : ""} Easy Apply.` : `Connected (${n}). It goes live once the site owner approves it.`);
      window.renderEmployerSettings(box, say);
    };
    wireRows($("ea-links"), () => window.renderEmployerSettings(box, say), say);
  };
  // Site owner: every connection, with Approve / Pause / Remove.
  window.renderEmployerAdmin = async function (box, say) {
    if (!box) return;
    let res = await api("GET");
    if (!res.ok || !res.data.admin) return (box.innerHTML = '<p class="help">Couldn’t load company connections.</p>');
    let links = res.data.links;
    box.innerHTML = `${res.data.ready ? "" : `<p class="help bad">${esc(ERR.encryption_not_configured)}</p>`}${links.length ? links.map((l) => linkRow(l, true)).join("") : '<p class="help">No companies have connected yet.</p>'}<p class="help">Approve a company only if you trust that the person really recruits for it: applicants’ resumes go to whichever hiring system the key belongs to.</p>`;
    wireRows(box, () => window.renderEmployerAdmin(box, say), say);
  };
})();

// A link ending in #connect-company (e.g. a recruiter's invite) opens the connect form.
window.addEventListener("load", () => {
  if (location.hash !== "#connect-company") return;
  history.replaceState(null, "", location.pathname + location.search);
  let tries = 0,
    timer = setInterval(() => {
      if (++tries > 40) return clearInterval(timer);
      if (!document.getElementById("lb-employers") && typeof window.lbOpenSettings === "function" && tries === 2) window.lbOpenSettings("settings");
      let btn = document.getElementById("ea-connect-open");
      if (!btn) return;
      clearInterval(timer);
      if (document.getElementById("ea-connect-form")?.hidden) btn.click();
      btn.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 250);
});
