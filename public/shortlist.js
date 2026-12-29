/* Heart buttons: saves listing slugs in this browser only (localStorage). */
(function () {
  var KEY = "hb_short", ok = function (s) { return /^[a-z0-9-]{1,80}$/.test(s); };
  function get() { try { return JSON.parse(localStorage.getItem(KEY) || "[]").filter(ok); } catch (e) { return []; } }
  function put(a) { try { localStorage.setItem(KEY, JSON.stringify(Array.from(new Set(a)).slice(0, 50))); } catch (e) {} }
  function paint(btn, on) { btn.setAttribute("aria-pressed", on ? "true" : "false"); btn.textContent = on ? "\u2665" : "\u2661"; btn.title = on ? "Remove from shortlist" : "Save to shortlist"; btn.setAttribute("aria-label", btn.title); }
  function make(slug) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "heart"; b.dataset.slug = slug;
    paint(b, get().indexOf(slug) > -1);
    b.addEventListener("click", function (e) {
      e.preventDefault(); e.stopPropagation();
      var l = get(), on = l.indexOf(slug) === -1;
      put(on ? l.concat(slug) : l.filter(function (s) { return s !== slug; }));
      document.querySelectorAll('.heart[data-slug="' + slug + '"]').forEach(function (h) { paint(h, on); });
    });
    return b;
  }
  function decorate() {
    document.querySelectorAll(".card").forEach(function (card) {
      if (card.querySelector(".heart") || card.closest("#sl-grid")) return;
      var a = card.querySelector("a[data-slug]"), slug = a && a.dataset.slug;
      if (!slug && card.classList.contains("big")) { var m = location.pathname.match(/^\/listing\/([a-z0-9-]+)/); slug = m && m[1]; }
      if (!slug || !ok(slug)) return;
      card.appendChild(make(slug));
    });
  }
  var t;
  function later() { clearTimeout(t); t = setTimeout(decorate, 50); }
  decorate();
  if (window.MutationObserver) new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
})();
