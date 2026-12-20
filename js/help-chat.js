// Help assistant and feedback, for job seekers (the app) and recruiters (/recruiter).
// A round "?" button opens a panel with two tabs:
//   Ask       – questions about using The Looney Bin, answered by AI from the help guide
//               (functions/api/assistant.js). The conversation isn't saved anywhere.
//   Feedback  – bug, idea, question or praise, with an optional 1–5 rating (functions/api/feedback.js).
// The site owner also gets a "Feedback from users" list in Admin › People and invites.
(function () {
  if (window.__lbHelp) return;
  window.__lbHelp = true;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const api = async (path, body) => {
    try {
      let r = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  };
  const page = () => (location.pathname.startsWith("/recruiter") ? "recruiter" : document.querySelector("[data-page].active")?.dataset.page || document.querySelector('[id^="page-"]:not([hidden])')?.id.replace("page-", "") || "app");
  // Minimal, safe formatting for answers: escape first, then **bold**, links to this site, line breaks.
  const fmt = (t) =>
    esc(t)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/(^|\s)(\/[a-z][\w/-]*)/g, (m, sp, path) => `${sp}<a href="${path}">${path}</a>`)
      .replace(/https:\/\/the-looney-bin\.pages\.dev[\w/.-]*/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`)
      .replace(/\n/g, "<br>");
  const recruiter = () => location.pathname.startsWith("/recruiter");
  const STARTERS = {
    seeker: ["How is my match score calculated?", "How do I tailor my resume to a job?", "How do I track which resume I sent?", "How do job alerts work?"],
    recruiter: ["How do I connect Greenhouse or Lever?", "How long does company review take?", "How do I get the Verified employer badge?", "My verification email didn't arrive"],
  };
  const KINDS = [
    ["bug", "🐞 Bug"],
    ["idea", "💡 Idea"],
    ["question", "❓ Question"],
    ["praise", "🎉 Praise"],
  ];
  const STATUS = { new: "Sent", seen: "Read by the team", planned: "Planned", done: "Done" };
  let chat = [],
    busy = false,
    tab = "ask",
    fbKind = "idea",
    fbRating = 0;

  const btn = document.createElement("button");
  btn.id = "help-fab";
  btn.type = "button";
  btn.setAttribute("aria-label", "Help and feedback");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = '<span aria-hidden="true">?</span>';
  const panel = document.createElement("section");
  panel.id = "help-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Help and feedback");
  panel.innerHTML = `<header><div><b>Help</b><small>Ask how to do something, or tell us what you think</small></div><button type="button" class="help-x" aria-label="Close">×</button></header>
<nav role="tablist"><button role="tab" data-tab="ask" aria-selected="true">Ask</button><button role="tab" data-tab="feedback" aria-selected="false">Feedback</button></nav>
<div class="help-body" data-pane="ask"><div id="help-log" aria-live="polite"></div><form id="help-form"><textarea id="help-q" rows="1" maxlength="1200" placeholder="Ask a question…" aria-label="Your question"></textarea><button type="submit" aria-label="Send">➤</button></form><p class="help-note">AI answers from The Looney Bin’s help guide and can be wrong. Chats aren’t saved. Never share passwords or codes.</p></div>
<div class="help-body" data-pane="feedback" hidden><form id="fb-form"><div class="fb-kinds" role="radiogroup" aria-label="Type">${KINDS.map(([k, l]) => `<button type="button" role="radio" data-kind="${k}" aria-checked="${k === fbKind}">${l}</button>`).join("")}</div>
<div class="fb-rate" role="radiogroup" aria-label="How is The Looney Bin working for you?"><span>How’s it working for you?</span>${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" data-rate="${n}" aria-label="${n} of 5" aria-checked="false">★</button>`).join("")}</div>
<textarea id="fb-msg" rows="4" maxlength="4000" placeholder="What happened, or what would make this better?" aria-label="Your feedback"></textarea><button type="submit" class="btn btn-primary" id="fb-send">Send feedback</button><div id="fb-status" role="status"></div></form><h4>Your feedback</h4><div id="fb-mine"><p class="help-note">Nothing sent yet.</p></div></div>`;
  document.body.append(btn, panel);
  const $ = (id) => document.getElementById(id);

  function open(show = panel.hidden) {
    panel.hidden = !show;
    btn.setAttribute("aria-expanded", String(show));
    if (show) {
      if (!chat.length) renderLog();
      (tab === "ask" ? $("help-q") : $("fb-msg")).focus();
      if (tab === "feedback") loadMine();
    }
  }
  function setTab(t) {
    tab = t;
    panel.querySelectorAll("[role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    panel.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== t));
    if (t === "feedback") loadMine();
    (t === "ask" ? $("help-q") : $("fb-msg")).focus();
  }
  btn.onclick = () => open();
  panel.querySelector(".help-x").onclick = () => open(false);
  panel.querySelectorAll("[role=tab]").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  document.addEventListener("keydown", (e) => e.key === "Escape" && !panel.hidden && open(false));

  // ---- Ask
  function renderLog() {
    let starters = STARTERS[recruiter() ? "recruiter" : "seeker"];
    $("help-log").innerHTML =
      (chat.length ? "" : `<div class="help-msg bot">Hi! I can explain how anything in The Looney Bin works${recruiter() ? " for recruiters" : ""}. Try one of these:</div><div class="help-chips">${starters.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>`) +
      chat
        .map(
          (m, i) =>
            `<div class="help-msg ${m.role === "user" ? "me" : "bot"}">${m.role === "user" ? esc(m.content).replace(/\n/g, "<br>") : fmt(m.content)}${
              m.feedback && !m.sent ? `<div class="help-fbq">Send this to the team as feedback?<button type="button" data-send-fb="${i}">Send as feedback</button></div>` : m.sent ? '<div class="help-fbq">✓ Sent to the team. Thank you!</div>' : ""
            }${m.sources?.length && m.role !== "user" ? `<small>From: ${m.sources.slice(0, 2).map(esc).join(" · ")}</small>` : ""}</div>`,
        )
        .join("") +
      (busy ? '<div class="help-msg bot help-typing"><i></i><i></i><i></i></div>' : "");
    $("help-log").scrollTop = $("help-log").scrollHeight;
  }
  async function ask(q) {
    q = String(q || "").trim();
    if (!q || busy) return;
    chat.push({ role: "user", content: q });
    busy = true;
    renderLog();
    let r = await api("/api/assistant", { messages: chat.map(({ role, content }) => ({ role, content })), page: page() });
    busy = false;
    if (r.ok) chat.push({ role: "assistant", content: r.data.reply, feedback: r.data.feedback, sources: r.data.sources, question: q });
    else chat.push({ role: "assistant", content: r.status === 429 ? "You’ve asked a lot of questions in a short time. Please try again a bit later." : r.status === 401 ? "Please sign in again to use help." : "Sorry, I couldn’t answer just now. Try again, or send it as feedback.", feedback: r.status !== 429 && r.status !== 401, question: q });
    renderLog();
  }
  $("help-log").addEventListener("click", async (e) => {
    let q = e.target.closest("[data-q]");
    if (q) return ask(q.dataset.q);
    let f = e.target.closest("[data-send-fb]");
    if (f) {
      let m = chat[Number(f.dataset.sendFb)];
      f.disabled = true;
      let kind = /\b(bug|broken|error|crash|doesn.?t work|not working|wrong|fails?)\b/i.test(m.question) ? "bug" : /\b(love|great|thanks?|awesome|amazing)\b/i.test(m.question) ? "praise" : /\?\s*$/.test(m.question) ? "question" : "idea";
      let r = await api("/api/feedback", { kind, message: m.question, page: page() });
      if (r.ok) m.sent = true;
      else f.disabled = false;
      renderLog();
    }
  });
  $("help-form").onsubmit = (e) => {
    e.preventDefault();
    let q = $("help-q").value;
    $("help-q").value = "";
    $("help-q").style.height = "";
    ask(q);
  };
  $("help-q").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("help-form").requestSubmit();
    }
  });
  $("help-q").addEventListener("input", (e) => {
    e.target.style.height = "";
    e.target.style.height = Math.min(120, e.target.scrollHeight) + "px";
  });

  // ---- Feedback
  panel.querySelector(".fb-kinds").onclick = (e) => {
    let b = e.target.closest("[data-kind]");
    if (!b) return;
    fbKind = b.dataset.kind;
    panel.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
  };
  panel.querySelector(".fb-rate").onclick = (e) => {
    let b = e.target.closest("[data-rate]");
    if (!b) return;
    fbRating = Number(b.dataset.rate) === fbRating ? 0 : Number(b.dataset.rate);
    panel.querySelectorAll("[data-rate]").forEach((x) => {
      x.classList.toggle("on", Number(x.dataset.rate) <= fbRating);
      x.setAttribute("aria-checked", String(Number(x.dataset.rate) === fbRating));
    });
  };
  $("fb-form").onsubmit = async (e) => {
    e.preventDefault();
    let message = $("fb-msg").value.trim(),
      st = $("fb-status");
    if (message.length < 3) return (st.textContent = "Write a few words first.");
    $("fb-send").disabled = true;
    let r = await api("/api/feedback", { kind: fbKind, rating: fbRating || undefined, message, page: page() });
    $("fb-send").disabled = false;
    st.textContent = r.ok ? "✓ Thanks! The team will read it." : r.status === 429 ? "That’s a lot of feedback at once. Please try again later." : "Couldn’t send it. Please try again.";
    st.classList.toggle("bad", !r.ok);
    if (r.ok) {
      $("fb-msg").value = "";
      loadMine();
    }
  };
  async function loadMine() {
    let r = await api("/api/feedback");
    if (!r.ok) return;
    let list = r.data.feedback || [];
    $("fb-mine").innerHTML = list.length
      ? list
          .map(
            (f) =>
              `<div class="fb-item"><div><b>${esc((KINDS.find((k) => k[0] === f.kind) || [0, "💬 Other"])[1])}</b><span class="fb-st fb-${esc(f.status)}">${esc(STATUS[f.status] || f.status)}</span></div><p>${esc(f.message)}</p>${f.reply ? `<p class="fb-reply"><b>Team:</b> ${esc(f.reply)}</p>` : ""}<small>${new Date(f.created_at * 1000).toLocaleDateString()}</small></div>`,
          )
          .join("")
      : '<p class="help-note">Nothing sent yet.</p>';
  }

  // ---- Admin › People and invites: feedback from everyone.
  async function adminFeedback(box) {
    let r = await api("/api/feedback?all=1");
    if (!r.ok) return (box.innerHTML = '<p class="help">Couldn’t load feedback.</p>');
    let list = r.data.feedback || [],
      counts = list.reduce((a, f) => ((a[f.status] = (a[f.status] || 0) + 1), a), {}),
      rated = list.filter((f) => f.rating),
      avg = rated.length ? (rated.reduce((a, f) => a + f.rating, 0) / rated.length).toFixed(1) : null;
    box.innerHTML =
      `<p class="help">${list.length} message${list.length === 1 ? "" : "s"} · ${counts.new || 0} new${avg ? ` · average rating ${avg}/5 from ${rated.length}` : ""}</p>` +
      (list.length
        ? list
            .map(
              (f) =>
                `<div class="fb-item" data-fb="${esc(f.id)}"><div><b>${esc((KINDS.find((k) => k[0] === f.kind) || [0, "💬 Other"])[1])}</b>${f.rating ? ` <span class="fb-stars">${"★".repeat(f.rating)}</span>` : ""} · ${esc(f.name || "Deleted account")} ${f.email ? `&lt;${esc(f.email)}&gt;` : ""} · ${f.account_type === "recruiter" ? "recruiter" : "job seeker"}${f.page ? ` · on ${esc(f.page)}` : ""} · ${new Date(f.created_at * 1000).toLocaleString()}</div><p>${esc(f.message)}</p><div class="lb-row"><select data-fb-status>${Object.keys(STATUS).map((s) => `<option value="${s}"${s === f.status ? " selected" : ""}>${s}</option>`).join("")}</select><input data-fb-note maxlength="1000" placeholder="Reply shown to them (optional)" value="${esc(f.reply || "")}"><button class="btn btn-sm" data-fb-save>Save</button></div></div>`,
            )
            .join("")
        : "");
    box.onclick = async (e) => {
      let b = e.target.closest("[data-fb-save]");
      if (!b) return;
      let row = b.closest("[data-fb]"),
        s = await api("/api/feedback", { action: "status", id: row.dataset.fb, status: row.querySelector("[data-fb-status]").value, note: row.querySelector("[data-fb-note]").value });
      b.textContent = s.ok ? "Saved ✓" : "Failed";
      setTimeout(() => (b.textContent = "Save"), 1500);
    };
  }
  new MutationObserver(() => {
    let anchor = document.getElementById("lb-employers-admin");
    if (!anchor || document.getElementById("lb-feedback-admin")) return;
    let sec = document.createElement("div");
    sec.className = "lb-sec";
    sec.innerHTML = '<h3>Feedback from users</h3><div id="lb-feedback-admin" class="lb-list"><p class="help">Loading…</p></div>';
    anchor.closest(".lb-sec").after(sec);
    adminFeedback(sec.querySelector("#lb-feedback-admin"));
  }).observe(document.body, { childList: true, subtree: true });

  window.lbHelp = { open: () => open(true), ask: (q) => (open(true), ask(q)), feedback: () => (open(true), setTab("feedback")) };
})();
