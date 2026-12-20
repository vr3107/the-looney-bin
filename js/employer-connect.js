// Company connections for Easy Apply: the "Your companies" area of the recruiter workspace
// (connect Greenhouse or Lever from a careers link, replace keys, pause, remove) and the site
// owner's approval list in Admin: people and invites. See docs/EASY_APPLY.md.
(function () {
  const esc = window.esc || ((x = "") => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
  const $ = (id) => document.getElementById(id);
  const ERR = {
    encryption_not_configured: "Easy Apply isn’t switched on yet: the site owner needs to add the EMPLOYER_KEY_SECRET setting in Cloudflare.",
    invalid_board: "Enter the job board name exactly as it appears in your careers page address.",
    board_not_found: "No public job board was found with that name. Check the spelling.",
    board_unreachable: "That job board couldn’t be reached. Try again in a minute.",
    invalid_key: "That doesn’t look like an API key. Paste the whole key.",
    already_connected: "That job board is already connected.",
    company_required: "Enter the company name.",
    rate_limited: "Too many tries. Please wait a while and try again.",
    bad_url: "Paste a full web address, like https://careers.yourcompany.com.",
    recruiter_only: "Company connections are for recruiter accounts.",
    email_not_verified: "Confirm your work email first: open the link we emailed you.",
  };
  const errText = (d) => ERR[d?.error] || "Something went wrong. Please try again.";
  // ---------- employers: connect a company (recruiter workspace) ----------
  const STATUS = { pending: "In review", approved: "Live", paused: "Paused" };
  const CHECK = {
    matched: (d) => `✓ ${d || "Company website"} links to this job board`,
    not_found: (d) => `⚠ Not found on ${d || "the company website"}`,
    no_domain: () => "⚠ No company website on record",
    owner_verified: () => "✓ Checked by the site owner",
  };
  const ago = (t) => {
    let h = (Date.now() / 1000 - t) / 3600;
    return h < 1 ? "just now" : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
  };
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
    let check = CHECK[l.domainCheck] ? CHECK[l.domainCheck](l.ownerDomain) : "",
      late = l.status === "pending" && Date.now() / 1000 - l.createdAt > 48 * 3600,
      review = l.status === "pending" ? ` · submitted ${ago(l.createdAt)}${admin ? (late ? " · <b class='bad'>over 48 hours</b>" : "") : " · usually 24–48 hours"}` : "";
    return `<div data-link="${esc(l.id)}"><span><b>${esc(l.company)}</b>${l.verified ? ' <span class="ea-verified" title="Approved, work email confirmed, and the job board is on the company’s website">✓ Verified employer</span>' : ""} <span class="help">${esc(l.providerName)} · ${esc(l.board)}</span><br><span class="help">${esc(STATUS[l.status] || l.status)}${review}${check ? " · " + esc(check) : ""} · ${l.applications} application${l.applications === 1 ? "" : "s"} sent${admin && l.ownerEmail ? ` · added by ${esc(l.ownerEmail)}${l.ownerCompany ? ` (${esc(l.ownerCompany)})` : ""} · ${l.ownerVerified ? "✓ work email confirmed" : "work email not confirmed"}` : ""}${l.contact ? " · " + esc(l.contact) : ""}</span>${l.lastError ? `<br><span class="help bad">${esc(l.lastError)}</span>` : ""}${
      l.recent?.length ? `<br><span class="help">Last 30 days: ${l.recent.slice(0, 6).map((r) => `${esc(r.title)} (${r.applications})`).join(" · ")}${l.recent.length > 6 ? ` · +${l.recent.length - 6} more` : ""}</span>` : ""
    }</span><span class="lb-row">${
      admin && l.status !== "approved" ? `<button class="btn btn-sm btn-primary" data-act="${l.status === "pending" ? "approve" : "resume"}">${l.status === "pending" ? "Approve" : "Resume"}</button>` : ""
    }${admin && l.domainCheck !== "owner_verified" && l.domainCheck !== "matched" ? '<button class="btn btn-sm" data-act="verify" title="You checked this company another way, e.g. by phone or its LinkedIn page">Mark checked</button>' : ""}${l.status === "approved" ? '<button class="btn btn-sm" data-act="pause">Pause</button>' : ""}${!admin || l.lastError ? '<button class="btn btn-sm" data-act="key">New key</button>' : ""}<button class="btn btn-sm" data-act="remove">Remove</button></span></div>`;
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
      // The recruiter's own company name (from sign-up) is used; the board's name is shown above.
      $("ea-co").value = window.LB_USER?.company || f.company;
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
      let r = await api("POST", { company: $("ea-co").value, provider: chosen.provider, board: chosen.board, key: $("ea-key").value, contact: $("ea-contact").value, url: $("ea-url").value.trim() });
      add.disabled = false;
      if (!r.ok) return say(errText(r.data), true);
      $("ea-key").value = "";
      let n = `${r.data.openJobs} open job${r.data.openJobs === 1 ? "" : "s"}`;
      say(
        r.data.status === "approved"
          ? `Connected: ${n} now offer${r.data.openJobs === 1 ? "s" : ""} Easy Apply.`
          : `Connected (${n}). We review new companies within 24–48 hours.${r.data.domainCheck === "matched" ? ` Your website ${r.data.domain} links to this job board, which speeds up the review.` : r.data.domain ? ` We couldn’t find this job board on ${r.data.domain}. Linking to it from your careers page helps the review.` : ""}`,
      );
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
