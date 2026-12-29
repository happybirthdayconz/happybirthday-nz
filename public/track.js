// Counts clicks on listing links (listing, website, phone) so we can report how a listing is performing.
(function () {
  function send(e) {
    var a = e.target.closest && e.target.closest("[data-track]");
    if (!a) return;
    var body = JSON.stringify({ slug: a.getAttribute("data-slug"), type: a.getAttribute("data-track") });
    try {
      if (navigator.sendBeacon) navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }));
      else fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true });
    } catch (x) {}
  }
  document.addEventListener("click", send);
  document.addEventListener("auxclick", send);
})();
