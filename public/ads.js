// Google AdSense setup. Leave ADSENSE_CLIENT empty until Google approves your site.
// Then fill in your publisher ID and the ad unit IDs you create in AdSense.
const ADSENSE_CLIENT = "ca-pub-6290013689261991";
const AD_SLOTS = { home_top: "4626784210", home_bottom: "2514792049", listing: "9687539207" }; // ad unit IDs from AdSense
(function () {
  if (!ADSENSE_CLIENT) return;
  const slots = [...document.querySelectorAll(".ad-slot[data-slot]")].filter((el) => AD_SLOTS[el.dataset.slot]);
  if (!slots.length) return;
  if (!document.querySelector('script[src*="adsbygoogle.js"]')) {
  const s = document.createElement("script");
  s.async = true;
  s.crossOrigin = "anonymous";
  s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(ADSENSE_CLIENT);
  document.head.appendChild(s);
  }
  slots.forEach((el) => {
    const ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.style.display = "block";
    ins.setAttribute("data-ad-client", ADSENSE_CLIENT);
    ins.setAttribute("data-ad-slot", AD_SLOTS[el.dataset.slot]);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", "true");
    el.appendChild(ins);
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  });
})();
