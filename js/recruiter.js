// Recruiter workspace (/recruiter): companies connected to Easy Apply, application counts, and
// the recruiter's own account settings. Job-seeker accounts are sent to the job search app.
(async function () {
  const $ = (id) => document.getElementById(id),
    esc = (x = "") => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const api = async (path, method = "GET", body) => {
    let r = await fetch(path, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    return { ok: !!r?.ok, status: r?.status || 0, data: r ? await r.json().catch(() => ({})) : {} };
  };
  let me = await api("/api/auth/me");
  if (!me.data.user) return location.replace("/signin?as=recruiter");
  let user = me.data.user,
    owner = user.role === "owner";
  if (user.accountType !== "recruiter" && !owner) return location.replace("/");
  localStorage.setItem(LB_USER_KEY, JSON.stringify(user));
  window.LB_USER = user;
  document.body.hidden = false;
  $("rw-hello").textContent = `Welcome, ${user.name.split(" ")[0]}`;
  $("avatar").textContent = (user.name || "?").trim()[0].toUpperCase();
  if (owner) $("rw-seeker-link").hidden = false;
  const say = (t, bad) => {
    $("rw-status").textContent = t;
    $("rw-status").classList.toggle("bad", !!bad);
  };
  // A recruiter confirms their work email before connecting companies.
  const verifiedNow = () => owner || user.emailVerified;
  function verifyCard() {
    let q = new URLSearchParams(location.search),
      card = $("rw-verify");
    if (q.has("verified") || q.has("verify")) history.replaceState(null, "", "/recruiter");
    if (verifiedNow()) {
      card.hidden = !q.has("verified");
      card.className = "rw-card rw-ok";
      card.innerHTML = `<h2>✓ Work email confirmed</h2><p class="help">${esc(user.email)} is confirmed${user.company ? ` for ${esc(user.company)}` : ""}. You can connect your company below.</p>`;
      return;
    }
    card.hidden = false;
    card.className = "rw-card rw-warn";
    card.innerHTML = `<h2>Confirm your work email</h2><p>${q.get("verify") === "expired" ? "That link has expired or was already used. " : ""}We sent a link to <b>${esc(user.email)}</b>. Open it to confirm this is your email${user.company ? ` at ${esc(user.company)}` : ""}. Then you can connect your company.</p><form class="lb-row rw-code" id="rw-code-form"><label for="rw-code">Or enter the 6-digit code from the email</label><input id="rw-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" pattern="[0-9 ]*"><button class="btn btn-sm btn-primary">Confirm</button></form>
<p class="help">It can take a few minutes to arrive. Check your spam folder too.</p><div class="lb-row"><button class="btn btn-sm" id="rw-resend">Send a new email</button><span class="help" id="rw-resend-status" role="status"></span></div>`;
    $("rw-code-form").onsubmit = async (e) => {
      e.preventDefault();
      let code = $("rw-code").value.replace(/\D/g, "");
      if (code.length !== 6) return ($("rw-resend-status").textContent = "Enter all 6 digits.");
      let r = await api("/api/auth/verify-code", "POST", { code });
      if (r.ok && r.data.verified) {
        user.emailVerified = true;
        localStorage.setItem(LB_USER_KEY, JSON.stringify(user));
        history.replaceState(null, "", "/recruiter?verified=1");
        return refresh();
      }
      $("rw-resend-status").textContent =
        r.data.error === "code_wrong" ? `That code isn’t right. ${r.data.left} tr${r.data.left === 1 ? "y" : "ies"} left.` : r.data.error === "code_expired" ? "That code has expired or was used up. Send a new email." : r.data.error === "rate_limited" ? "Too many tries. Wait a while and try again." : "Couldn’t check the code. Try again.";
    };
    $("rw-resend").onclick = async () => {
      $("rw-resend").disabled = true;
      let r = await api("/api/auth/verify-resend", "POST", {});
      $("rw-resend-status").textContent = r.ok ? `Sent to ${user.email}.` : r.data.error === "rate_limited" ? "You’ve asked for several links today. Try again tomorrow." : "Couldn’t send it. Try again in a minute.";
    };
  }
  async function refresh() {
    verifyCard();
    if (!verifiedNow()) {
      $("lb-employers").innerHTML = '<p class="help">After you confirm your work email, you can connect your company’s Greenhouse or Lever jobs here.</p>';
      return stats();
    }
    await window.renderEmployerSettings($("lb-employers"), (t, bad) => (say(t, bad), stats()));
    stats();
  }
  // Confirmed in another tab: pick it up when this tab is shown again.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || verifiedNow()) return;
    let r = await api("/api/auth/me");
    if (r.data.user?.emailVerified) {
      Object.assign(user, r.data.user);
      localStorage.setItem(LB_USER_KEY, JSON.stringify(user));
      history.replaceState(null, "", "/recruiter?verified=1");
      refresh();
    }
  });
  async function stats() {
    let r = await api("/api/employers");
    if (!r.ok) return;
    let mine = r.data.links.filter((l) => !r.data.admin || l.ownerEmail === user.email);
    $("rw-live").textContent = mine.filter((l) => l.status === "approved").length;
    $("rw-pending").textContent = mine.filter((l) => l.status === "pending").length;
    $("rw-30").textContent = mine.reduce((a, l) => a + (l.recent || []).reduce((b, x) => b + x.applications, 0), 0);
    $("rw-all").textContent = mine.reduce((a, l) => a + (l.applications || 0), 0);
    // First visit: open the connect form straight away.
    if (!mine.length && verifiedNow() && !refresh.opened && $("ea-connect-open") && $("ea-connect-form")?.hidden) {
      refresh.opened = true;
      $("ea-connect-open").click();
    }
  }
  await refresh();

  // ---- account menu and settings ----
  const close = () => ($("modalroot").innerHTML = "");
  window.closeModal = close;
  function menu() {
    if ($("lb-menu")) return $("lb-menu").remove();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="lb-menu" class="lb-menu" role="menu"><div class="lb-menu-who"><b>${esc(user.name)} <i class="lb-badge">Recruiter</i></b><span>${esc(user.email)}${user.company ? " · " + esc(user.company) : ""}</span></div><button role="menuitem" data-act="settings">Account settings</button><button role="menuitem" data-act="signout">Sign out</button></div>`,
    );
    $("lb-menu").onclick = async (e) => {
      let act = e.target.closest("[data-act]")?.dataset.act;
      if (!act) return;
      $("lb-menu").remove();
      if (act === "signout") {
        await api("/api/auth/signout", "POST", {});
        localStorage.removeItem(LB_USER_KEY);
        location.replace("/signin?as=recruiter");
      } else settings();
    };
  }
  document.addEventListener("click", (e) => {
    if (e.target.closest("#avatar")) menu();
    else if (!e.target.closest("#lb-menu")) $("lb-menu")?.remove();
  });
  function settings() {
    $("modalroot").innerHTML = `<div class="modalback" id="rw-back"><div class="modal lb-settings" role="dialog" aria-modal="true" aria-labelledby="rw-set-title"><div class="modalhead"><div><div class="eyebrow">RECRUITER ACCOUNT</div><h2 id="rw-set-title">Account settings</h2><div class="sub">${esc(user.email)}</div></div><button class="x" id="rw-x" aria-label="Close">×</button></div>
<div class="lb-sec"><h3>Your name</h3><div class="lb-row"><input id="rw-name" value="${esc(user.name)}" maxlength="80" autocomplete="name"><button class="btn btn-sm" id="rw-name-save">Save</button></div></div>
<div class="lb-sec"><h3>${user.hasPassword ? "Change password" : "Set a password"}</h3>${user.hasPassword ? '<input id="rw-pw-cur" type="password" placeholder="Current password" autocomplete="current-password">' : ""}<input id="rw-pw-new" type="password" placeholder="New password (at least 10 characters)" autocomplete="new-password"><div class="lb-row"><button class="btn btn-sm" id="rw-pw-save">Update password</button><span class="help">Other devices will be signed out.</span></div></div>
<div class="lb-sec"><h3>Sign-in activity</h3><div id="rw-activity" class="lb-list lb-activity"><p class="help">Loading…</p></div><div class="lb-row"><button class="btn btn-sm" id="rw-others">Sign out all other devices</button></div></div>
<div class="lb-sec lb-danger"><h3>Delete account</h3><p class="help">Deletes your recruiter account and disconnects your companies from Easy Apply. This can’t be undone.</p>${user.hasPassword ? '<input id="rw-del-pw" type="password" placeholder="Your password" autocomplete="current-password">' : ""}<div class="lb-row"><input id="rw-del-confirm" placeholder="Type DELETE to confirm" autocomplete="off"><button class="btn btn-sm" id="rw-del">Delete my account</button></div></div>
<div id="rw-set-status" class="lb-status" role="status" aria-live="polite"></div></div></div>`;
    const st = (t, bad) => {
        $("rw-set-status").textContent = t;
        $("rw-set-status").classList.toggle("bad", !!bad);
      },
      msg = (r) => r.data.message || { credentials_invalid: "Your current password isn’t right.", rate_limited: "Too many tries. Wait a few minutes.", name_required: "Enter your name." }[r.data.error] || "Something went wrong. Please try again.";
    $("rw-x").onclick = close;
    $("rw-back").onclick = (e) => e.target.id === "rw-back" && close();
    $("rw-name-save").onclick = async () => {
      let r = await api("/api/auth/profile", "POST", { name: $("rw-name").value });
      if (r.ok) (user.name = r.data.name), localStorage.setItem(LB_USER_KEY, JSON.stringify(user)), ($("rw-hello").textContent = `Welcome, ${user.name.split(" ")[0]}`);
      st(r.ok ? "Saved." : msg(r), !r.ok);
    };
    $("rw-pw-save").onclick = async () => {
      let r = await api("/api/auth/password", "POST", { current: $("rw-pw-cur")?.value || "", next: $("rw-pw-new").value });
      st(r.ok ? "Password updated. Other devices were signed out." : msg(r), !r.ok);
    };
    $("rw-others").onclick = async () => {
      let r = await api("/api/auth/signout-others", "POST", {});
      st(r.ok ? `Signed out ${r.data.removed} other device${r.data.removed === 1 ? "" : "s"}.` : msg(r), !r.ok);
    };
    $("rw-del").onclick = async () => {
      if ($("rw-del-confirm").value.trim() !== "DELETE") return st("Type DELETE to confirm.", true);
      let r = await api("/api/auth/delete", "POST", { confirm: "DELETE", password: $("rw-del-pw")?.value || "" });
      if (!r.ok) return st(r.data.error === "owner_cannot_delete" ? "The site owner’s account can’t be deleted while others exist." : msg(r), true);
      localStorage.removeItem(LB_USER_KEY);
      location.replace("/signin?as=recruiter");
    };
    api("/api/auth/security").then((r) => {
      const LABEL = { account_created: "Account created", signin: "Signed in", signin_google: "Signed in with Google", signin_failed: "Failed sign-in attempt (wrong password)", password_changed: "Password changed", signed_out_other_devices: "Signed out other devices", employer_connected: "Connected a company for Easy Apply", email_verified: "Work email confirmed" };
      $("rw-activity").innerHTML = r.ok && r.data.events.length ? r.data.events.map((e) => `<div class="${e.type === "signin_failed" ? "warn" : ""}"><span><b>${esc(LABEL[e.type] || e.type)}</b><br><span class="help">${esc(e.ip)}</span></span><span class="help">${esc(new Date(e.at * 1000).toLocaleString())}</span></div>`).join("") : '<p class="help">No activity recorded yet.</p>';
    });
  }
})();
