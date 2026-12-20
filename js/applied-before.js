// "You've applied here before": every application is kept with its job in the tracker (date,
// job, exact resume sent). When you look at or apply to a job at a company you've already applied
// to, this says when, for which job, and with which resume — on search cards, in job details, in
// the Easy Apply form, and before opening a company's application page.
(function () {
  // Company names compared loosely: "Acme, Inc." = "ACME" = "Acme Technologies LLC".
  const SUFFIX = /\b(the|inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|technologies|technology|tech|group|holdings|plc|gmbh|ag|sa|pvt|private|usa|us)\b/g;
  function companyKey(name) {
    let raw = String(name || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " "),
      key = raw.replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
    return key || raw.replace(/\s+/g, " ").trim();
  }
  const APPLIED = new Set(["Applied", "Interview", "Offer", "Rejected"]);
  const fmt = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  // Every application on record: one per job, the most recent if a job was applied to more than once.
  function applications() {
    return (data.jobs || [])
      .filter((j) => j.appliedAt || APPLIED.has(j.status))
      .map((j) => {
        let last = (j.applicationHistory || []).slice(-1)[0];
        return {
          id: j.id,
          url: j.url || "",
          company: j.company || "",
          key: companyKey(j.company),
          title: j.title || "a job",
          at: j.appliedAt || last?.appliedAt || j.added || null,
          resume: j.appliedResumeName || last?.appliedResume?.name || "",
          via: j.appliedVia || last?.via || "",
          status: j.status || "Applied",
        };
      })
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  }
  const sameJob = (a, job) => a.id === job.id || (a.url && job.url && a.url.replace(/[?#].*$/, "") === job.url.replace(/[?#].*$/, ""));
  // { here: application to this exact job | null, company: other applications to the same company }
  window.appliedBefore = function (job) {
    if (!job) return { here: null, company: [] };
    let key = companyKey(job.company),
      all = applications();
    return {
      here: all.find((a) => sameJob(a, job)) || null,
      company: key && key !== "company not listed" ? all.filter((a) => a.key === key && !sameJob(a, job)) : [],
    };
  };
  const line = (a) => `<b>${esc(a.title)}</b>${a.at ? ` on ${esc(fmt(a.at))}` : ""}${a.resume ? ` with <b>${esc(a.resume)}</b>` : ""}${a.via ? ` (${esc(a.via)})` : ""} · now ${esc(a.status)}`;
  window.appliedBeforeHtml = function (job) {
    let { here, company } = window.appliedBefore(job);
    if (!here && !company.length) return "";
    let parts = [];
    if (here) parts.push(`<p><b>You already applied to this job</b>${here.at ? ` on ${esc(fmt(here.at))}` : ""}${here.resume ? ` with <b>${esc(here.resume)}</b>` : ""}. Status: ${esc(here.status)}.</p>`);
    if (company.length)
      parts.push(`<p>You’ve applied to <b>${esc(job.company)}</b> ${company.length === 1 ? "before" : company.length + " times"}:</p><ul>${company.slice(0, 4).map((a) => `<li>${line(a)}</li>`).join("")}</ul>${company.length > 4 ? `<p class="help">and ${company.length - 4} more in Applications.</p>` : ""}`);
    return `<div class="applied-note" role="note">${parts.join("")}</div>`;
  };
  function plainSummary(job) {
    let { here, company } = window.appliedBefore(job),
      out = [];
    if (here) out.push(`You already applied to this job${here.at ? " on " + fmt(here.at) : ""}${here.resume ? " with " + here.resume : ""}.`);
    if (company.length) out.push(`You've applied to ${job.company} before: ` + company.slice(0, 3).map((a) => `${a.title}${a.at ? " on " + fmt(a.at) : ""}${a.resume ? " with " + a.resume : ""}`).join("; ") + ".");
    return out.join("\n\n");
  }

  // Search cards: a badge, and a mark so the Apply link can check first.
  const baseCard = window.jobCardHtml;
  window.jobCardHtml = function (x) {
    let html = baseCard(x),
      { here, company } = window.appliedBefore(x);
    if (!here && !company.length) return html;
    let badge = here
      ? `<span class="jc-badge jc-badge-applied" title="${esc(plainSummary(x))}">✓ Applied${here.at ? " " + esc(fmt(here.at)) : ""}</span>`
      : `<span class="jc-badge jc-badge-applied-co" title="${esc(plainSummary(x))}">Applied to ${esc(x.company)} before</span>`;
    return html.replace('<div class="jc-badges">', '<div class="jc-badges">' + badge).replace(/^<article class="card job jc"/, `<article class="card job jc" data-applied-before="${esc(encodeURIComponent(x.id))}"`);
  };
  // Job details: the full note at the top.
  const findJob = (id) => (data.jobs || []).find((x) => x.id === id) || (window.liveResults || []).find((x) => x.id === id) || (typeof liveListings !== "undefined" ? (liveListings || []).find((x) => x.id === id) : null);
  const baseDetails = window.openDetails;
  window.openDetails = function (id) {
    baseDetails.apply(this, arguments);
    let job = findJob(id),
      head = document.querySelector("#modalroot .modalhead");
    if (!job || !head || document.querySelector("#modalroot .applied-note")) return;
    let html = window.appliedBeforeHtml(job);
    if (html) head.insertAdjacentHTML("afterend", html);
  };
  // Before opening a company's application page from a card: say so, and let them decide.
  document.addEventListener(
    "click",
    (e) => {
      let a = e.target.closest("article[data-applied-before] a[href]");
      if (!a || !/apply/i.test(a.textContent || "")) return;
      let job = findJob(decodeURIComponent(a.closest("article").dataset.appliedBefore));
      if (!job) return;
      if (!confirm(plainSummary(job) + "\n\nOpen the application page anyway?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  window.companyKey = companyKey;
})();
