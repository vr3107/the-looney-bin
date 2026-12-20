// Forgot password (job seekers and recruiters): ask for an email, then set a new password with
// the emailed link (#token=…) or the 6-digit code.
(function () {
  const $ = (id) => document.getElementById(id),
    params = new URLSearchParams(location.search),
    recruiter = params.get("as") === "recruiter",
    token = (new URLSearchParams(location.hash.slice(1)).get("token") || "").trim(),
    MESSAGES = {
      email_invalid: "Enter a valid email address.",
      rate_limited: "Too many tries. Please wait a while and try again.",
      reset_expired: "This reset link or code has expired or was already used. Send a new email.",
      same_origin_required: "This request was blocked. Reload the page and try again.",
    };
  // Keep the token out of the address bar, history and anything that reads it later.
  if (token) history.replaceState(null, "", location.pathname + location.search);
  let step = token ? "link" : "email";
  const signinHref = "/signin" + (recruiter ? "?as=recruiter" : "");
  $("r-back").href = signinHref;
  if (params.get("email")) $("r-email").value = params.get("email");
  function show(msg) {
    $("r-error").textContent = msg || "";
    $("r-error").hidden = !msg;
  }
  function ok(msg) {
    $("r-ok").textContent = msg || "";
    $("r-ok").hidden = !msg;
  }
  function paint() {
    $("r-email-field").hidden = step === "link";
    $("r-code-field").hidden = step !== "code";
    $("r-pw-field").hidden = step === "email";
    $("r-again").hidden = step === "email";
    $("r-email").readOnly = step === "code";
    $("r-sub").textContent =
      step === "email" ? "Enter the email you sign in with. We’ll send a reset link and a 6-digit code." : step === "code" ? "Enter the code from the email and choose a new password. Or just open the link in the email." : "Choose a new password for your account.";
    $("r-submit").textContent = step === "email" ? "Send reset email" : "Set new password";
    (step === "email" ? $("r-email") : step === "code" ? $("r-code") : $("r-password")).focus();
  }
  async function post(action, body) {
    let r = await fetch("/api/auth/" + action, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  $("pw-toggle").addEventListener("click", () => {
    let i = $("r-password"),
      show = i.type === "password";
    i.type = show ? "text" : "password";
    $("pw-toggle").textContent = show ? "Hide" : "Show";
  });
  $("r-again").addEventListener("click", (e) => {
    e.preventDefault();
    step = "email";
    ok("");
    show("");
    paint();
  });
  $("reset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    show("");
    let btn = $("r-submit");
    btn.disabled = true;
    try {
      if (step === "email") {
        let email = $("r-email").value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show(MESSAGES.email_invalid);
        let { status, data } = await post("forgot", { email });
        if (status !== 200) return show(MESSAGES[data.error] || "Something went wrong. Please try again.");
        ok(`If ${email} has an account, a reset email is on its way. It can take a few minutes; check spam too. The link and code expire in ${data.minutes || 60} minutes.`);
        step = "code";
        return paint();
      }
      let body = { password: $("r-password").value };
      if (step === "link") body.token = token;
      else (body.email = $("r-email").value.trim()), (body.code = $("r-code").value.replace(/\D/g, ""));
      if (step === "code" && body.code.length !== 6) return show("Enter the 6-digit code from the email.");
      let { status, data } = await post("reset", body);
      if (status === 200) {
        location.href = (data.accountType === "recruiter" ? "/signin?as=recruiter&" : "/signin?") + "reset=1";
        return;
      }
      if (data.error === "password_weak") return show(data.message || "Choose a stronger password.");
      if (data.error === "code_wrong") return show(data.left ? `That code isn’t right. ${data.left} ${data.left === 1 ? "try" : "tries"} left.` : "That code isn’t right.");
      if (data.error === "reset_expired") {
        step = "email";
        paint();
      }
      show(MESSAGES[data.error] || "Something went wrong. Please try again.");
    } finally {
      btn.disabled = false;
    }
  });
  paint();
})();
