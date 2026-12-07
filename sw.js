// The Looney Bin service worker: shows job-alert notifications and opens the job when one is tapped.
// It doesn't cache pages, so the site always loads fresh.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: "New job match", body: event.data ? event.data.text() : "" };
  }
  const url = typeof d.url === "string" && /^https:\/\//.test(d.url) ? d.url : "/";
  event.waitUntil(
    self.registration.showNotification(d.title || "New job match", {
      body: d.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: d.tag || undefined,
      data: { url, siteUrl: d.siteUrl || "/" },
      actions: [
        { action: "open", title: "View job" },
        { action: "site", title: "Open Looney Bin" },
      ],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {},
    target = event.action === "site" ? d.siteUrl || "/" : d.url || "/";
  event.waitUntil(self.clients.openWindow(target));
});
