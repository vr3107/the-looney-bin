// Sign-in and sign-up pages.
(async function () {
  const mode = document.body.dataset.mode,
    signup = mode === "signup",
    $ = (id) => document.getElementById(id),
    form = $("auth-form"),
    error = $("auth-error"),
    submit = $("auth-submit");
  const MESSAGES = {
    credentials_invalid: "That email or password isn’t right.",
    rate_limited: "Too many attempts. Please wait a few minutes and try again.",
    email_invalid: "Enter a valid email address.",
    email_taken: "An account with this email already exists. Sign in instead.",
    name_required: "Enter your name.",
    invite_invalid: "That invite code isn’t valid, has expired, or has already been used.",
    signup_closed: "New sign-ups are closed right now.",
    account_suspended: "This account has been suspended. Contact the site admin.",
    google_invalid: "Google sign-in didn’t work. Please try again.",
    accounts_not_configured: "Accounts aren’t set up on this site yet.",
    same_origin_required: "This request was blocked. Reload the page and try again.",
    company_required: "Enter your company’s name.",
    work_email_required: "Use your work email at your company (not Gmail, Yahoo, Outlook or another personal email). We’ll send a link to confirm it.",
    website_required: "Enter your company’s website, like acme.com.",
    domain_mismatch: "Your work email must be on your company’s website domain. For example, for acme.com use you@acme.com.",
  };
  const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|zoho|zohomail|yandex|tutanota|tuta|fastmail|hey|qq|163|126|rediffmail|inbox|hushmail|mailfence|duck|yopmail|mailinator|guerrillamail|10minutemail|tempmail|sharklasers)\.[a-z.]+$/i;
  // Same rule as the server: careers.acme.com → acme.com; www.acme.co.uk → acme.co.uk.
  function baseDomain(v) {
    let host = String(v || "").trim().toLowerCase();
    try {
      host = new URL(/^https?:\/\//.test(host) ? host : "https://" + host).hostname;
    } catch {
      return "";
    }
    host = host.replace(/^www\./, "").replace(/\.$/, "");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return "";
    return host.split(".").slice(/\.(co|com|org|net|ac|gov|edu|ltd|plc)\.[a-z]{2}$/.test(host) ? -3 : -2).join(".");
  }
  function show(message) {
    error.textContent = message;
    error.hidden = !message;
  }
  document.querySelectorAll('[data-only="signup"]').forEach((n) => !signup && n.remove());
  if (!signup && new URLSearchParams(location.search).get("reset") === "1") {
    let n = document.createElement("div");
    n.className = "auth-ok";
    n.setAttribute("role", "status");
    n.textContent = "Your password was changed. Sign in with your new password.";
    error.before(n);
  }
  // Forgot password keeps the email already typed.
  $("forgot-link")?.addEventListener("click", (e) => {
    let v = $("f-email").value.trim();
    if (!v) return;
    e.preventDefault();
    let u = new URL(e.currentTarget.href, location.href);
    u.searchParams.set("email", v);
    location.href = u.pathname + u.search;
  });
  // Job seeker or recruiter: each has its own sign-in and sign-up (…?as=recruiter, or /recruiters/signin).
  let params = new URLSearchParams(location.search),
    as = params.get("as") === "recruiter" ? "recruiter" : "seeker";
  const paint = () => {
    document.body.dataset.as = as;
    document.querySelectorAll(".auth-pitch[data-as]").forEach((n) => (n.hidden = n.dataset.as !== as));
    for (let t of ["seeker", "recruiter"]) {
      let tab = $("tab-" + t),
        q = new URLSearchParams(location.search);
      if (t === "recruiter") q.set("as", "recruiter");
      else q.delete("as");
      tab.href = location.pathname + (q.toString() ? "?" + q : "");
      tab.setAttribute("aria-selected", String(t === as));
    }
    let r = as === "recruiter";
    document.querySelectorAll('[data-for="recruiter"]').forEach((n) => (n.hidden = !r));
    $("email-label").textContent = r && signup ? "Work email" : "Email";
    let fl = $("forgot-link");
    if (fl) fl.href = "/reset" + (r ? "?as=recruiter" : "");
    $("auth-title").textContent = signup ? (r ? "Create a recruiter account" : "Create your account") : r ? "Recruiter sign in" : "Welcome back";
    $("auth-sub").textContent = signup ? (r ? "Connect your company’s jobs to Easy Apply in a few minutes." : "Start tracking your job search in a couple of minutes.") : r ? "Sign in to manage your companies and Easy Apply." : "Sign in to pick up where you left off.";
    document.title = (signup ? "Create your account" : "Sign in") + (r ? " · Recruiters" : "") + " · The Looney Bin";
  };
  for (let t of ["seeker", "recruiter"])
    $("tab-" + t).onclick = (e) => {
      e.preventDefault();
      as = t;
      history.replaceState(null, "", $("tab-" + t).href);
      paint();
      if (signup && config.firstAccount) $("auth-sub").textContent = "You’re the first person here, so this account will be the owner.";
    };
  paint();
  submit.textContent = signup ? "Create account" : "Sign in";
  $("f-password").autocomplete = signup ? "new-password" : "current-password";
  $("auth-switch").innerHTML = signup ? 'Already have an account? <a href="/signin">Sign in</a>' : 'New here? <a href="/signup">Create an account</a>';
  $("pw-toggle").onclick = () => {
    let f = $("f-password"),
      showing = f.type === "text";
    f.type = showing ? "password" : "text";
    $("pw-toggle").textContent = showing ? "Show" : "Hide";
    $("pw-toggle").setAttribute("aria-label", showing ? "Show password" : "Hide password");
  };
  let invite = new URLSearchParams(location.search).get("invite") || "";
  if (signup && invite) $("f-invite").value = invite.slice(0, 40);

  // Finish signing in: load the account's data into this browser, or bring in
  // data saved here before accounts existed, then open the app.
  async function enter(user) {
    submit.textContent = "Loading your workspace…";
    localStorage.setItem(LB_USER_KEY, JSON.stringify(user));
    // Recruiter accounts have their own workspace and no job-search data to load.
    if (user.accountType === "recruiter") return location.replace("/recruiter");
    let pulled = await lbPullToLocal(user.id).catch(() => null);
    if (pulled && pulled.count === 0 && lbAnonHasData() && !localStorage.getItem("lb.anon.imported")) {
      localStorage.setItem(lbDataKey(user.id), localStorage.getItem(LB_ANON_KEY));
      localStorage.setItem("lb.anon.imported", user.id);
      localStorage.setItem("lb.import.files", user.id);
    }
    // Back to an app's "Allow access" screen if sign-in started there (this site's own page only).
    let next = new URLSearchParams(location.search).get("next") || "";
    location.replace(/^\/oauth\/authorize\?[^\\\s]*$/.test(next) && !next.startsWith("//") ? next : "/");
  }

  let me = await lbApi("/api/auth/me").catch(() => null);
  if (me?.ok && me.data.user) return enter(me.data.user);
  localStorage.removeItem(LB_USER_KEY);
  let config = (await lbApi("/api/auth/config").catch(() => null))?.data || {};
  if (config.error) show(MESSAGES[config.error] || "The account service isn’t available right now.");
  if (signup) {
    if (config.firstAccount) $("auth-sub").textContent = "You’re the first person here, so this account will be the owner.";
    else if (config.signup === "invite") {
      $("invite-field").hidden = false;
      $("auth-sub").textContent = "The Looney Bin is invite-only for now. Enter the invite code you were given.";
    } else if (config.signup === "closed") {
      show(MESSAGES.signup_closed);
      submit.disabled = true;
    }
  }
  if (lbAnonHasData() && !localStorage.getItem("lb.anon.imported"))
    $("auth-sub").insertAdjacentHTML("afterend", `<p class="auth-note">Resumes and jobs already saved in this browser will be moved into your account${signup ? "" : " if it’s new"}.</p>`);

  form.onsubmit = async (e) => {
    e.preventDefault();
    show("");
    let body = { email: $("f-email").value.trim(), password: $("f-password").value, accountType: as };
    if (signup && as === "recruiter") {
      body.company = $("f-company").value.trim();
      if (body.company.length < 2) return show(MESSAGES.company_required);
      if (FREE_MAIL.test(body.email.split("@")[1] || "")) return show(MESSAGES.work_email_required);
      body.website = $("f-website").value.trim();
      let site = baseDomain(body.website);
      if (!site) return show(MESSAGES.website_required);
      if (baseDomain(body.email.split("@")[1] || "") !== site) return show(`Your work email must be on ${site}, like you@${site}.`);
    }
    if (signup) {
      body.name = $("f-name").value.trim();
      body.invite = $("f-invite")?.value.trim() || "";
      if (!body.name) return show(MESSAGES.name_required);
      if (body.password.length < 10) return show("Use at least 10 characters for your password.");
      if (!$("invite-field").hidden && !body.invite) return show("Enter your invite code.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email)) return show(MESSAGES.email_invalid);
    if (!body.password) return show("Enter your password.");
    submit.disabled = true;
    let label = submit.textContent;
    submit.textContent = signup ? "Creating your account…" : "Signing in…";
    let r = await lbApi("/api/auth/" + mode, { method: "POST", body }).catch(() => null);
    if (r?.ok) return enter(r.data.user);
    // A recruiter invite always makes a recruiter account: switch to the recruiter form for the company details.
    if (signup && as !== "recruiter" && ["company_required", "website_required", "work_email_required", "domain_mismatch"].includes(r?.data?.error)) {
      submit.disabled = false;
      submit.textContent = label;
      $("tab-recruiter").click();
      return show("This invite is for a recruiter account. Add your company’s name and website, and use your work email.");
    }
    submit.disabled = false;
    submit.textContent = label;
    show(!r ? "Couldn’t reach the server. Check your connection and try again." : r.data.message || MESSAGES[r.data.error] || "Something went wrong. Please try again.");
  };

  // Google sign-in appears only when a Google client ID is configured.
  if (config.googleClientId) {
    let s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => {
      google.accounts.id.initialize({
        client_id: config.googleClientId,
        callback: async (res) => {
          show("");
          let r = await lbApi("/api/auth/google", { method: "POST", body: { credential: res.credential, invite: $("f-invite")?.value.trim() || invite, accountType: as, company: $("f-company")?.value.trim() || "", website: $("f-website")?.value.trim() || "" } }).catch(() => null);
          if (r?.ok) return enter(r.data.user);
          show(["company_required", "work_email_required", "website_required", "domain_mismatch"].includes(r?.data.error) ? MESSAGES[r.data.error] : r?.data.error === "invite_invalid" ? "This Google account doesn’t have an account here yet. Sign up with an invite code first." : MESSAGES[r?.data.error] || "Google sign-in didn’t work. Please try again.");
        },
      });
      google.accounts.id.renderButton($("google-btn"), { theme: "outline", size: "large", width: 340, text: signup ? "signup_with" : "signin_with" });
      $("google-box").hidden = false;
    };
    document.head.appendChild(s);
  }
})();
