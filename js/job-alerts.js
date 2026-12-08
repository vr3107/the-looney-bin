// Job alerts: saved searches the scheduled check (GitHub Actions, every ~15 minutes) runs for
// you while the site is closed. When a new posting matches the chosen resume at or above the
// chosen match %, that job is sent to this device as a notification and to your email.
(function () {
  const THRESHOLDS = [60, 70, 75, 80, 85, 90, 95];
  let state = { alerts: [], devices: [], recent: [], emailReady: false, publicKey: "", loaded: false, error: "", prefs: null, held: 0 },
    editing = null;

  const myTz = () => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
    } catch {
      return "America/New_York";
    }
  };
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  const deviceLabel = () => {
    const ua = navigator.userAgent;
    const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "This device";
    const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
    return br ? `${os} · ${br}` : os;
  };
  const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));
  const baseResumes = () => (data.resumes || []).filter((r) => !r.jobId && String(r.text || "").trim());
  const resumeName = (id) => {
    const r = (data.resumes || []).find((x) => x.id === id);
    return r ? (typeof resumeDisplayName === "function" ? resumeDisplayName(r) : r.name || "Resume") : "A resume that was removed";
  };
  const ago = (sec) => {
    if (!sec) return "not yet";
    const m = Math.round((Date.now() / 1000 - sec) / 60);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "request_failed"), { code: j.error, info: j });
    return j;
  }
  const errorText = (e) =>
    ({
      resume_not_found: "That resume hasn't finished saving to your account yet. Wait a few seconds and try again.",
      roles_required: "Enter at least one job title to watch for.",
      too_many_alerts: "You can have up to 10 alerts. Remove one first.",
      too_many_devices: "Notifications are on for 10 devices already. Turn them off on one first.",
      rate_limited: "Too many changes in a short time. Wait a few minutes and try again.",
      sign_in_required: "Sign in again to manage alerts.",
    })[e.code] || "That didn't work. Check your connection and try again.";

  async function load() {
    try {
      state = { ...state, ...(await api("GET", "/api/alerts")), loaded: true, error: "" };
      await syncAutoTz();
    } catch (e) {
      state = { ...state, loaded: true, error: errorText(e) };
    }
    render();
  }

  // ---------- this device's notifications ----------
  async function registration() {
    return (await navigator.serviceWorker.getRegistration("/")) || navigator.serviceWorker.register("/sw.js", { scope: "/" });
  }
  async function currentSub() {
    if (!pushSupported()) return null;
    try {
      return await (await registration()).pushManager.getSubscription();
    } catch {
      return null;
    }
  }
  window.alertsEnablePush = async function () {
    try {
      if (!state.publicKey) await load();
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return toast("Notifications are blocked for this site. Allow them in your browser or phone settings.");
      const reg = await registration();
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) });
      await api("POST", "/api/push", { ...sub.toJSON(), label: deviceLabel() });
      toast("Notifications are on for this device.");
      await load();
    } catch (e) {
      toast(e.code ? errorText(e) : "Couldn't turn on notifications here: " + (e.message || e));
    }
  };
  window.alertsDisablePush = async function () {
    const sub = await currentSub();
    if (sub) {
      await api("DELETE", "/api/push", { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    toast("Notifications are off for this device.");
    load();
  };
  window.alertsTestPush = async function () {
    try {
      const reg = await registration();
      await reg.showNotification("Test: Senior Data Engineer · Example Co", {
        body: "92% match with your resume · Remote, US\nThis is how job alerts will look.",
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        data: { url: location.origin + "/", siteUrl: "/" },
      });
    } catch (e) {
      toast("Couldn't show a notification: " + (e.message || e));
    }
  };

  // ---------- time zone for sending hours (6 AM–6 PM) ----------
  // Automatic follows the device (updated whenever this page is opened somewhere new);
  // a chosen time zone stays until changed.
  const US_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];
  const allZones = () => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [...US_ZONES, "America/Toronto", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney"];
    }
  };
  const zoneName = (tz) => {
    try {
      const short = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
      return `${tz.replace(/_/g, " ")}${short ? ` (${short})` : ""}`;
    } catch {
      return tz;
    }
  };
  const effectiveTz = () => (state.prefs && !state.prefs.tzAuto ? state.prefs.tz : myTz());
  async function syncAutoTz() {
    // Automatic: keep the saved time zone in step with where this device is.
    const p = state.prefs;
    if (p && !p.tzAuto) return;
    if (p && p.tz === myTz()) return;
    if (!state.alerts.length && !p) return;
    try {
      state.prefs = (await api("POST", "/api/alerts", { prefs: { tzAuto: true, tz: myTz() } })).prefs;
    } catch {}
  }
  window.alertsSetTz = async function (value) {
    const body = value === "auto" ? { tzAuto: true, tz: myTz() } : { tzAuto: false, tz: value };
    try {
      state.prefs = (await api("POST", "/api/alerts", { prefs: body })).prefs;
      toast(`Sending hours: 6 AM–6 PM, ${zoneName(state.prefs.tz)}.`);
      render();
    } catch (e) {
      toast(errorText(e));
    }
  };
  function tzPicker() {
    const auto = !state.prefs || state.prefs.tzAuto,
      current = effectiveTz(),
      zones = allZones(),
      us = US_ZONES.filter((z) => zones.includes(z)),
      rest = zones.filter((z) => !US_ZONES.includes(z));
    const opt = (z) => `<option value="${esc(z)}" ${!auto && z === current ? "selected" : ""}>${esc(zoneName(z))}</option>`;
    return `<div class="field alert-tz"><label for="al-tz">Send between 6 AM and 6 PM in</label><select id="al-tz" onchange="alertsSetTz(this.value)">
      <option value="auto" ${auto ? "selected" : ""}>Automatic: where I am now · ${esc(zoneName(myTz()))}</option>
      <optgroup label="United States">${us.map(opt).join("")}</optgroup>
      <optgroup label="All time zones">${rest.map(opt).join("")}</optgroup>
    </select></div>`;
  }

  // ---------- alerts ----------
  window.alertsEdit = function (id) {
    editing = id === "new" ? { id: "", resumeId: data.activeResumeId || baseResumes()[0]?.id || "", roles: (window.activeResume && window.activeResume()?.targetRoles) || data.profile?.role || "", location: data.profile?.location || "United States", remoteOnly: false, threshold: 80, push: true, email: true, active: true } : { ...state.alerts.find((a) => a.id === id) };
    render();
    document.getElementById("al-roles")?.focus();
  };
  window.alertsCancel = function () {
    editing = null;
    render();
  };
  window.alertsSave = async function (ev) {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const body = {
      id: editing?.id || undefined,
      resumeId: f.get("resumeId"),
      roles: f.get("roles"),
      location: f.get("location"),
      remoteOnly: f.get("remoteOnly") === "on",
      threshold: Number(f.get("threshold")),
      push: f.get("push") === "on",
      email: f.get("email") === "on",
      active: editing?.active !== false,
      tz: myTz(),
    };
    try {
      if (typeof window.accountSyncNow === "function") await window.accountSyncNow().catch(() => {});
      await api("POST", "/api/alerts", body);
      editing = null;
      toast(body.id ? "Alert updated." : "Alert created. The first check runs within about 15 minutes.");
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  window.alertsToggle = async function (id) {
    const a = state.alerts.find((x) => x.id === id);
    if (!a) return;
    try {
      await api("POST", "/api/alerts", { ...a, active: !a.active, tz: myTz() });
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  window.alertsDelete = async function (id) {
    if (!confirm("Delete this alert? Jobs it already sent stay in your notifications and email.")) return;
    try {
      await api("DELETE", "/api/alerts?id=" + encodeURIComponent(id));
      toast("Alert deleted.");
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };

  function formHtml() {
    const e = editing,
      resumes = baseResumes();
    if (!resumes.length) return `<div class="empty" style="padding:22px"><strong>Add a resume first.</strong><p>Alerts compare new jobs with one of your resumes. Upload one under My profile.</p><button class="btn btn-sm" onclick="navigate('profile')">Go to My profile</button></div>`;
    return `<form class="alert-form" onsubmit="alertsSave(event)">
      <div class="field"><label for="al-resume">Resume to match</label><select id="al-resume" name="resumeId">${resumes.map((r) => `<option value="${esc(r.id)}" ${r.id === e.resumeId ? "selected" : ""}>${esc(resumeName(r.id))}</option>`).join("")}</select></div>
      <div class="field"><label for="al-roles">Job titles to watch (comma-separated)</label><input id="al-roles" name="roles" required maxlength="300" value="${esc(e.roles || "")}" placeholder="e.g. Data Engineer, Analytics Engineer"></div>
      <div class="alert-grid">
        <div class="field"><label for="al-loc">Location</label><input id="al-loc" name="location" maxlength="120" value="${esc(e.location || "")}" placeholder="United States, Ohio, Cleveland, OH…"></div>
        <div class="field"><label for="al-th">Notify me at</label><select id="al-th" name="threshold">${THRESHOLDS.map((t) => `<option value="${t}" ${t === e.threshold ? "selected" : ""}>${t}% match or higher</option>`).join("")}</select></div>
      </div>
      <div class="alert-checks">
        <label><input type="checkbox" name="remoteOnly" ${e.remoteOnly ? "checked" : ""}> Remote jobs only</label>
        <label><input type="checkbox" name="push" ${e.push !== false ? "checked" : ""}> Phone / browser notification</label>
        <label><input type="checkbox" name="email" ${e.email !== false ? "checked" : ""}> Email</label>
      </div>
      <div class="modalactions"><button type="button" class="btn" onclick="alertsCancel()">Cancel</button><button class="btn btn-primary">${e.id ? "Save changes" : "Create alert"}</button></div>
    </form>`;
  }

  async function render() {
    const box = document.getElementById("alerts-body");
    if (!box) return;
    if (!state.loaded) {
      box.innerHTML = `<div class="card panel"><p class="muted">Loading your alerts…</p></div>`;
      return;
    }
    const sub = await currentSub(),
      perm = pushSupported() ? Notification.permission : "unsupported",
      email = (typeof lbCurrentUser === "function" && lbCurrentUser()?.email) || "your account email";
    let device;
    if (!pushSupported()) {
      device = isIOS() && !standalone()
        ? `<p>On iPhone, notifications work once the site is on your home screen:</p><ol class="alert-steps"><li>Tap the <b>Share</b> button in Safari.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Looney Bin</b> from your home screen, sign in, and come back to <b>Job alerts</b> to turn notifications on.</li></ol>`
        : `<p>This browser can't receive notifications. Use Chrome, Edge, Firefox or Safari (iPhone: add the site to your home screen first).</p>`;
    } else if (sub && perm === "granted") {
      device = `<p><b>✓ Notifications are on for this device.</b></p><div class="alert-actions"><button class="btn btn-sm" onclick="alertsTestPush()">Show a test notification</button><button class="btn btn-sm" onclick="alertsDisablePush()">Turn off here</button></div>`;
    } else if (perm === "denied") {
      device = `<p>Notifications are blocked for this site. Allow them in your ${isIOS() ? "iPhone Settings → Notifications → Looney Bin" : "browser's site settings"}, then reload this page.</p>`;
    } else {
      device = `<p>Get a notification on this device when a matching job is posted.</p><button class="btn btn-primary btn-sm" onclick="alertsEnablePush()">Turn on notifications</button>`;
    }
    const heldLine = state.held ? `<p class="small"><b>🌙 ${state.held} match${state.held === 1 ? "" : "es"} waiting</b> — found after 6 PM, sent together at 6 AM.</p>` : "";
    const devices = state.devices.length ? `<p class="muted small">Devices getting notifications: ${state.devices.map((d) => esc(d.label || "Device")).join(", ")}</p>` : "";
    const emailLine = state.emailReady ? `<p class="muted small">Emails go to <b>${esc(email)}</b>.</p>` : `<p class="muted small">Email alerts will start once email sending is connected for the site (see README → Job alerts). Notifications work without it.</p>`;
    const list = state.alerts.length
      ? state.alerts
          .map(
            (a) => `<div class="alert-row ${a.active ? "" : "off"}">
        <div><div class="alert-title">${esc(a.roles)}</div>
        <div class="muted small">${esc(resumeName(a.resumeId))} · ${esc(a.location || "Anywhere")}${a.remoteOnly ? " · remote only" : ""} · <b>${a.threshold}%+</b> · ${[a.push && "notification", a.email && "email"].filter(Boolean).join(" + ") || "no channel"}</div>
        <div class="muted small">${a.active ? `Last checked ${ago(a.lastRun)}` : "Paused"}</div></div>
        <div class="alert-actions"><button class="btn btn-sm" onclick="alertsToggle('${esc(a.id)}')">${a.active ? "Pause" : "Resume"}</button><button class="btn btn-sm" onclick="alertsEdit('${esc(a.id)}')">Edit</button><button class="btn btn-sm" onclick="alertsDelete('${esc(a.id)}')" aria-label="Delete alert">Delete</button></div>
      </div>`,
          )
          .join("")
      : `<p class="muted">No alerts yet. Create one to get new matching jobs sent to you.</p>`;
    box.innerHTML = `
      ${state.error ? `<div class="card panel"><p>${esc(state.error)}</p></div>` : ""}
      <div class="alerts-layout">
        <div class="card panel">
          <div class="panelhead"><h3>Your alerts</h3>${editing ? "" : `<button class="btn btn-primary btn-sm" onclick="alertsEdit('new')">+ New alert</button>`}</div>
          ${editing ? formHtml() : list}
        </div>
        <div>
          <div class="card panel"><div class="panelhead"><h3>Notifications</h3><span class="stat-ico">🔔</span></div>${heldLine}${device}${devices}${emailLine}${tzPicker()}</div>
        </div>
      </div>
      <div class="card panel" id="alerts-cal"></div>
      <p class="muted small">New postings are checked about every 15 minutes from the same sources and match scoring as Find roles. Matches are sent as soon as they're found between <b>6 AM and 6 PM</b> your time (${esc(zoneName(effectiveTz()))}); anything found overnight comes together in one email at 6 AM, and at 6 PM you get one recap email of everything sent that day. Only newly posted jobs (posted in the last 2 days) are sent, each once; the first check of a new alert only sends matches posted in the last day.</p>`;
    renderCal();
  }

  // ---------- calendar of sent jobs ----------
  // Month view: each day shows how many jobs were sent; pick a day to see them.
  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  let cal = { month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), sent: [], selected: dayKey(new Date()), loading: false, error: "" };
  async function loadMonth() {
    const from = Math.floor(cal.month.getTime() / 1000),
      to = Math.floor(new Date(cal.month.getFullYear(), cal.month.getMonth() + 1, 1).getTime() / 1000);
    cal.loading = true;
    renderCal();
    try {
      cal.sent = (await api("GET", `/api/alerts?from=${from}&to=${to}`)).sent || [];
      cal.error = "";
    } catch (e) {
      cal.sent = [];
      cal.error = errorText(e);
    }
    cal.loading = false;
    // Nothing on the selected day: show the latest day that has jobs.
    const days = byDay();
    if (!days.has(cal.selected) && days.size) cal.selected = [...days.keys()].sort().pop();
    renderCal();
  }
  function byDay() {
    const m = new Map();
    for (const r of cal.sent) {
      const k = dayKey(new Date(r.at * 1000));
      (m.get(k) || m.set(k, []).get(k)).push(r);
    }
    return m;
  }
  window.alertsCalMove = function (step) {
    cal.month = new Date(cal.month.getFullYear(), cal.month.getMonth() + step, 1);
    const now = new Date();
    cal.selected = cal.month.getFullYear() === now.getFullYear() && cal.month.getMonth() === now.getMonth() ? dayKey(now) : dayKey(cal.month);
    loadMonth();
  };
  window.alertsCalPick = function (k) {
    cal.selected = k;
    renderCal();
    document.getElementById("alerts-day")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  function renderCal() {
    const box = document.getElementById("alerts-cal");
    if (!box) return;
    const days = byDay(),
      y = cal.month.getFullYear(),
      m = cal.month.getMonth(),
      first = new Date(y, m, 1).getDay(),
      count = new Date(y, m + 1, 0).getDate(),
      today = dayKey(new Date()),
      now = new Date(),
      atCurrent = y === now.getFullYear() && m === now.getMonth(),
      title = cal.month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    let cells = "";
    for (let i = 0; i < first; i++) cells += `<div class="cal-cell empty"></div>`;
    for (let d = 1; d <= count; d++) {
      const k = `${y}-${pad(m + 1)}-${pad(d)}`,
        n = days.get(k)?.length || 0,
        future = k > today;
      cells += `<button type="button" class="cal-cell${n ? " has" : ""}${k === cal.selected ? " sel" : ""}${k === today ? " today" : ""}" ${future ? "disabled" : ""} onclick="alertsCalPick('${k}')" aria-label="${new Date(y, m, d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}: ${n} job${n === 1 ? "" : "s"} sent"><span class="cal-d">${d}</span>${n ? `<span class="cal-n">${n}</span>` : ""}</button>`;
    }
    const list = days.get(cal.selected) || [],
      dayTitle = new Date(cal.selected + "T12:00:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    const items = list.length
      ? list
          .map(
            (r) => `<li><div class="cal-job"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a><span class="cal-score">${r.score}%</span></div>
          <div class="muted small">${esc(r.company)} · ${new Date(r.at * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · alert: ${esc(r.roles)}</div></li>`,
          )
          .join("")
      : `<li class="muted">${cal.loading ? "Loading…" : "No jobs were sent on this day."}</li>`;
    box.innerHTML = `
      <div class="panelhead"><h3>Sent jobs</h3><span class="muted small">${cal.loading ? "Loading…" : `${cal.sent.length} this month`}</span></div>
      ${cal.error ? `<p>${esc(cal.error)}</p>` : ""}
      <div class="cal-wrap">
        <div class="cal">
          <div class="cal-head"><button type="button" class="btn btn-sm" onclick="alertsCalMove(-1)" aria-label="Previous month">‹</button><b>${esc(title)}</b><button type="button" class="btn btn-sm" onclick="alertsCalMove(1)" ${atCurrent ? "disabled" : ""} aria-label="Next month">›</button></div>
          <div class="cal-grid">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<div class="cal-dow">${d}</div>`).join("")}${cells}</div>
        </div>
        <div class="cal-day" id="alerts-day"><h4>${esc(dayTitle)}${list.length ? ` · ${list.length} job${list.length === 1 ? "" : "s"}` : ""}</h4><ul class="alert-recent">${items}</ul></div>
      </div>
      <p class="muted small">Sent jobs are kept for 60 days.</p>`;
  }

  window.renderAlertsPage = function () {
    render();
    load();
    loadMonth();
  };
  // Register the service worker early so a tapped notification can open the site.
  if (pushSupported()) window.addEventListener("load", () => registration().catch(() => {}));
  // Opened from the home screen or a notification with #alerts → go straight to the page.
  if (location.hash === "#alerts") document.addEventListener("DOMContentLoaded", () => typeof navigate === "function" && navigate("alerts"));
})();
