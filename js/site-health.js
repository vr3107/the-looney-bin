// Admin › People and invites › Site health: crash reports (server and browser) and outages,
// grouped by error with counts. Owners and admins only (functions/api/site-health.js).
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const api = async (body) => {
    let r = await fetch("/api/site-health", body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" }).catch(() => null);
    return r ? { ok: r.ok, data: await r.json().catch(() => ({})) } : { ok: false, data: {} };
  };
  const SRC = { server: "🖥 Server", browser: "🌐 Browser", uptime: "🔴 Outage" };
  const ago = (t) => {
    let s = Date.now() / 1000 - t;
    return s < 3600 ? Math.max(1, Math.round(s / 60)) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : new Date(t * 1000).toLocaleDateString();
  };
  async function load(box) {
    let r = await api();
    if (!r.ok) return (box.innerHTML = '<p class="help">Couldn’t load site health.</p>');
    let list = r.data.errors || [],
      open = list.filter((e) => e.status === "open");
    box.innerHTML =
      `<div class="lb-row"><p class="help" style="margin:0;flex:1">${open.length ? `<b class="sh-bad">${open.length} open problem${open.length === 1 ? "" : "s"}</b>` : '<b class="sh-good">✓ No open problems</b>'} · the admin team is emailed when a new error appears (then at most every 6 hours per error) and when the site goes down or comes back.</p>${open.length ? '<button class="btn btn-sm" data-sh-all>Resolve all</button>' : ""}</div>` +
      list
        .map(
          (e) =>
            `<details class="sh-item${e.status === "open" ? " open-err" : ""}" data-sig="${esc(e.sig)}"><summary><span>${SRC[e.source] || esc(e.source)}</span> <b>${esc(e.message)}</b> <small>×${e.count} · last ${ago(e.last_at)}${e.status === "resolved" ? " · resolved" : ""}</small></summary>${e.path ? `<div class="help">Where: ${esc(e.path)}</div>` : ""}${e.detail ? `<pre>${esc(e.detail)}</pre>` : ""}<div class="help">First seen ${new Date(e.first_at * 1000).toLocaleString()}${e.ua ? ` · ${esc(e.ua.slice(0, 90))}` : ""}</div><button class="btn btn-sm" data-sh-status="${e.status === "open" ? "resolved" : "open"}">${e.status === "open" ? "Mark resolved" : "Reopen"}</button></details>`,
        )
        .join("");
    box.onclick = async (ev) => {
      let b = ev.target.closest("[data-sh-status],[data-sh-all]");
      if (!b) return;
      b.disabled = true;
      await api(b.dataset.shAll !== undefined ? { action: "resolve_all" } : { sig: b.closest("[data-sig]").dataset.sig, status: b.dataset.shStatus });
      load(box);
    };
  }
  new MutationObserver(() => {
    let anchor = document.getElementById("lb-employers-admin");
    if (!anchor || document.getElementById("lb-site-health")) return;
    let sec = document.createElement("div");
    sec.className = "lb-sec";
    sec.innerHTML = '<h3>Site health</h3><div id="lb-site-health" class="lb-list"><p class="help">Loading…</p></div>';
    anchor.closest(".lb-sec").parentNode.insertBefore(sec, anchor.closest(".lb-sec").parentNode.querySelector(".lb-sec"));
    load(sec.querySelector("#lb-site-health"));
  }).observe(document.body, { childList: true, subtree: true });
})();
