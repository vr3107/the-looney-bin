// Crash reports from the browser: uncaught errors and failed promises in The Looney Bin's own code
// go to /api/crash, which scrubs personal details and tells the admin team (functions/_lib/errors.js).
// Errors from browser extensions or other sites' scripts are ignored. At most 5 reports a page.
(function () {
  if (window.__lbCrash) return;
  window.__lbCrash = true;
  const origin = location.origin,
    sent = new Set();
  let left = 5;
  const ours = (src) => !src || String(src).startsWith(origin);
  const page = () => location.pathname + (document.querySelector("[data-page].active")?.dataset.page ? "#" + document.querySelector("[data-page].active").dataset.page : "");
  function report(message, stack, src) {
    message = String(message || "").slice(0, 400);
    if (!message || !left || !ours(src) || sent.has(message)) return;
    // Only stacks that run through our own files.
    if (stack && !String(stack).includes(origin) && /https?:\/\//.test(stack)) return;
    sent.add(message);
    left--;
    try {
      fetch("/api/crash", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, stack: String(stack || "").slice(0, 3000), page: page() }) }).catch(() => {});
    } catch {}
  }
  addEventListener("error", (e) => {
    if (e.target && e.target !== window) return; // failed images/scripts, not crashes
    report(e.message || e.error?.message, e.error?.stack || `${e.filename}:${e.lineno}:${e.colno}`, e.filename);
  });
  addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    if (!(r instanceof Error)) return; // aborted requests and the like
    report(`Unhandled: ${r.message}`, r.stack, "");
  });
  window.lbReportCrash = (err, where) => report(`${where ? where + ": " : ""}${err?.message || err}`, err?.stack || "", "");
})();
