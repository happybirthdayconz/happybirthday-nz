#!/usr/bin/env python3
"""Builds the guide pages from content/guides/*.json.

Usage: python3 tools/build_guides.py
Writes public/guides/<slug>.html, public/guides/index.html and the guide block on the homepage.
Each JSON file needs: slug, title, description, category, published (YYYY-MM-DD), body (HTML).
"""
import urllib.parse
import json, glob, html, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "guides")
SITE = "https://happybirthday.co.nz"
IMG = SITE + "/og.png"
CATEGORIES = ["Planning", "Ideas", "Themes", "By age", "Milestones", "Games and activities", "Cakes", "Food", "Venues", "Seasonal", "Towns and regions", "Entertainment", "Checklists"]

GTM_HEAD = """<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-KD7LKPSB');</script>"""
GTM_BODY = '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-KD7LKPSB" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>'
ADS = '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6290013689261991" crossorigin="anonymous"></script>'
HEAD_TOP = '<!doctype html><html lang="en-NZ"><head><meta charset="utf-8">' + GTM_HEAD + '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&family=Plus+Jakarta+Sans:wght@400;600;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/style.css?v=4ecd63ee">'
HDR = '</head><body>' + GTM_BODY + '<header class="top"><div class="wrap"><a class="logo" href="/"><img src="/logo-mark.svg" alt="" width="38" height="38"><span class="lt">Happy<b>Birthday</b>.co.nz</span></a><nav class="nav"><a href="/regions/">Regions</a><a href="/guides/">Guides</a><details class="dd"><summary>Party tools</summary><div class="ddm"><a href="/planner">Party planner</a><a href="/games">Party games</a><a href="/songs">Happy Birthday song</a><a href="/guides/?q=card">Card messages</a><a href="/calendar">School and public holidays</a><a href="/shortlist">My shortlist</a></div></details><script>document.addEventListener("click",function(e){var d=document.querySelector(".dd");if(d&&!d.contains(e.target))d.removeAttribute("open")})</script><a href="/about">About</a><a class="btn" href="/submit">Add your business</a></nav></div></header>'
FTR = '<footer><div class="wrap foot"><span>&copy; Happy Birthday NZ</span><a href="/regions/">Regions</a><a href="/guides/">Guides</a><a href="/cakes">Cakes</a><a href="/venues">Venues</a><a href="/entertainers">Entertainers</a><a href="/supplies">Supplies</a><a href="/food">Food</a><a href="/planner">Planner</a><a href="/games">Games</a><a href="/calendar">Calendar</a><a href="/shortlist">Shortlist</a><a href="/resources">Schools and groups</a><a href="/sitemap">Site map</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/disclaimer">Disclaimer</a></div></footer></body></html>'
SOCIAL = '<meta property="og:site_name" content="Happy Birthday NZ"><meta property="og:locale" content="en_NZ"><meta property="og:image" content="%s"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="%s">' % (IMG, IMG)


def load():
    guides, errors = [], []
    for f in sorted(glob.glob(os.path.join(ROOT, "content", "guides", "*.json"))):
        d = json.load(open(f, encoding="utf-8"))
        name = os.path.basename(f)
        for k in ("slug", "title", "description", "category", "published", "body"):
            if not d.get(k):
                errors.append(f"{name}: missing {k}")
        if d.get("slug") and (not re.fullmatch(r"[a-z0-9-]+", d["slug"]) or d["slug"] + ".json" != name):
            errors.append(f"{name}: slug must be lowercase letters, digits and hyphens and match the file name")
        if d.get("category") not in CATEGORIES:
            errors.append(f"{name}: category must be one of {CATEGORIES}")
        if d.get("published") and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d["published"]):
            errors.append(f"{name}: published must be YYYY-MM-DD")
        if d.get("description") and len(d["description"]) > 175:
            errors.append(f"{name}: description is longer than 175 characters")
        if re.search(r"<script|<iframe|onclick=|javascript:", d.get("body", ""), re.I):
            errors.append(f"{name}: body must not contain scripts or iframes")
        if len(re.sub(r"<[^>]+>", " ", d.get("body", "")).split()) < 450:
            errors.append(f"{name}: body is under 450 words (too thin to publish)")
        guides.append(d)
    slugs = {g["slug"] for g in guides if g.get("slug")}
    titles = [g.get("title", "").lower() for g in guides]
    for t in set(titles):
        if titles.count(t) > 1:
            errors.append(f"duplicate title: {t}")
    for g in guides:
        for href in re.findall(r'href="/guides/([a-z0-9-]+)(?:\.html)?"', g.get("body", "")):
            if href not in slugs:
                errors.append(f"{g.get('slug')}: link to missing guide /guides/{href}.html")
    return guides, errors


def clean_links(body):
    """Links are written without .html, so rewrite old-style internal links."""
    return re.sub(r'(href="/(?!admin)[a-z0-9/-]+)\.html([?"#])', r'\1\2', body)


def page(g, guides):
    g = dict(g, body=clean_links(g["body"]))
    url = f"{SITE}/guides/{g['slug']}"
    t, d = html.escape(g["title"]), html.escape(g["description"], quote=True)
    ld = json.dumps({"@context": "https://schema.org", "@type": "Article", "headline": g["title"], "description": g["description"],
                     "datePublished": g["published"], "dateModified": g.get("modified", g["published"]), "mainEntityOfPage": url,
                     "image": IMG, "author": {"@type": "Organization", "name": "Happy Birthday NZ"},
                     "publisher": {"@type": "Organization", "name": "Happy Birthday NZ", "logo": {"@type": "ImageObject", "url": SITE + "/logo-mark.svg"}}}, ensure_ascii=False)
    others = [x for x in guides if x["slug"] != g["slug"]]
    others.sort(key=lambda x: (x["category"] != g["category"], x["published"]), reverse=False)
    same = [x for x in others if x["category"] == g["category"]]
    rest = [x for x in others if x["category"] != g["category"]]
    related = (sorted(same, key=lambda x: x["published"], reverse=True) + sorted(rest, key=lambda x: x["published"], reverse=True))[:3]
    rel = "".join(f'<li><a href="/guides/{x["slug"]}">{html.escape(x["title"])}</a></li>' for x in related)
    when = g["published"]
    crumbs = '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Home", "item": SITE + "/"},
        {"@type": "ListItem", "position": 2, "name": "Guides", "item": SITE + "/guides/"},
        {"@type": "ListItem", "position": 3, "name": g["title"], "item": url}]}, ensure_ascii=False) + '</script>'
    return (HEAD_TOP + f'<title>{t if len(t) + 22 > 66 else t + " | HappyBirthday.co.nz"}</title><meta name="description" content="{d}"><link rel="canonical" href="{url}">'
            f'<meta property="og:title" content="{t}"><meta property="og:description" content="{d}"><meta property="og:type" content="article"><meta property="og:url" content="{url}">'
            + SOCIAL + f'<script type="application/ld+json">{ld}</script>' + crumbs + ADS + HDR +
            f'<main class="wrap prose"><p class="crumb"><a href="/guides/">Guides</a> &middot; {html.escape(g["category"])}</p><h1>{t}</h1>'
            f'<p class="meta">By the Happy Birthday NZ team &middot; Published {pretty(when)}</p>' + g["body"] +
            f'<h2>More guides</h2><ul>{rel}</ul><p class="meta">General guidance only. Check details with each business before you book. See our <a href="/disclaimer">disclaimer</a>.</p></main>' + FTR)


def pretty(iso):
    y, m, d = iso.split("-")
    months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    return f"{int(d)} {months[int(m) - 1]} {y}"


def index(guides):
    newest = sorted(guides, key=lambda g: (g["published"], g["slug"]), reverse=True)
    sections = ""
    for c in CATEGORIES:
        items = [g for g in newest if g["category"] == c]
        if not items:
            continue
        sections += f'<section class="gsec" data-c="{html.escape(c)}"><h2>{html.escape(c)}</h2><ul class="guides">' + "".join(
            f'<li data-t="{html.escape((g["title"] + " " + g["description"] + " " + c).lower(), quote=True)}"><a href="/guides/{g["slug"]}"><b>{html.escape(g["title"])}</b></a><br><span>{html.escape(g["description"])}</span></li>' for g in items) + "</ul></section>"
    cats = [c for c in CATEGORIES if any(g["category"] == c for g in guides)]
    chips = '<button type="button" class="chip on" data-c="">All</button>' + "".join(f'<button type="button" class="chip" data-c="{html.escape(c)}">{html.escape(c)}</button>' for c in cats)
    bar = (f'<div class="gbar"><input id="gq" type="search" placeholder="Search guides, e.g. 21st, cake, allergy" aria-label="Search guides"><p id="gcount" class="meta" role="status"></p><div class="gchips">{chips}</div></div><p id="gnone" class="meta" hidden>No guides match. Try a different word, or <a href="/">search the directory</a>.</p>')
    js = ("<script>(function(){var q=document.getElementById('gq'),secs=[].slice.call(document.querySelectorAll('.gsec')),chips=[].slice.call(document.querySelectorAll('.gchips .chip')),cat='';"
          "function run(){var t=q.value.trim().toLowerCase(),words=t?t.split(/\\s+/):[],n=0;secs.forEach(function(s){var show=0;[].slice.call(s.querySelectorAll('li')).forEach(function(li){var ok=(!cat||s.getAttribute('data-c')===cat)&&words.every(function(w){return li.getAttribute('data-t').indexOf(w)>-1});li.hidden=!ok;if(ok)show++});s.hidden=!show;n+=show});"
          "document.getElementById('gnone').hidden=n>0;document.getElementById('gcount').textContent=(t||cat)?n+(n===1?' guide':' guides'):''}"
          "q.addEventListener('input',run);chips.forEach(function(c){c.addEventListener('click',function(){cat=c.getAttribute('data-c');chips.forEach(function(x){x.className='chip'+(x===c?' on':'')});run()})});var P=new URLSearchParams(location.search),pq=P.get('q'),pc=P.get('c');if(pq)q.value=pq.slice(0,60);if(pc){chips.forEach(function(x){if(x.getAttribute('data-c')===pc){cat=pc;chips.forEach(function(y){y.className='chip'+(y===x?' on':'')})}})}if(pq||pc)run();})();</script>")
    d = "Practical guides for planning a birthday in New Zealand: parties, cakes, food, venues and seasonal ideas."
    return (HEAD_TOP + f'<title>Birthday party guides | HappyBirthday.co.nz</title><meta name="description" content="{d}"><link rel="canonical" href="{SITE}/guides/">'
            f'<meta property="og:title" content="Birthday party guides | HappyBirthday.co.nz"><meta property="og:description" content="{d}"><meta property="og:type" content="website"><meta property="og:url" content="{SITE}/guides/">'
            + SOCIAL + ADS + HDR +
            f'<main class="wrap prose"><h1>Birthday party guides</h1><p class="lead">Practical, plain-English advice for planning a birthday in New Zealand.</p>{bar}{sections}</main>' + js + FTR)


def home_block(guides):
    newest = sorted(guides, key=lambda g: (g["published"], g["slug"]), reverse=True)[:6]
    li = "".join(f'<li><a href="/guides/{g["slug"]}"><b>{html.escape(g["title"])}</b></a></li>' for g in newest)
    cats = [c for c in CATEGORIES if any(g["category"] == c for g in guides)]
    chips = "".join(f'<a href="/guides/?c={urllib.parse.quote(c)}">{html.escape(c)}</a>' for c in cats)
    return f'<!--guides-start--><section class="wrap"><h2>Party planning guides</h2><p class="meta">Browse {len(guides)} guides by topic, or search them all.</p><p class="regionlinks">{chips}<a href="/guides/">Search all guides</a></p><h3>Newest</h3><ul class="guides">{li}</ul><p><a href="/guides/">See all guides</a></p></section><!--guides-end-->'


def bust_css():
    """Add a version to the stylesheet and script links so browsers always load the newest files after a change."""
    import hashlib
    files = glob.glob(os.path.join(ROOT, "public", "**", "*.html"), recursive=True) + [os.path.join(ROOT, "src", "worker.js"), os.path.join(ROOT, "tools", "build_guides.py")]
    for name in ("style.css", "app.js", "shortlist.js", "track.js"):
        v = hashlib.md5(open(os.path.join(ROOT, "public", name), "rb").read()).hexdigest()[:8]
        pat = re.compile(r'/' + re.escape(name) + r'(\?v=[0-9a-f]{8})?"')
        for f in files:
            s = open(f, encoding="utf-8").read()
            n = pat.sub('/' + name + '?v=' + v + '"', s)
            if n != s:
                open(f, "w", encoding="utf-8").write(n)


TOOLS = [
    ("Party planner and checklist", "/planner", "party planner checklist to-do list timeline plan organise"),
    ("Party games and how to play them", "/games", "games party games how to play pass the parcel musical statues"),
    ("Happy Birthday song: play and sing along", "/songs", "happy birthday song lyrics sing tune music"),
    ("NZ school terms and public holidays", "/calendar", "school terms school holidays public holidays long weekend dates calendar"),
]


def search_index(guides):
    """Small file used by the home page search to suggest matching guides and tools."""
    items = [{"t": t, "u": u, "k": (t + " " + k).lower()} for t, u, k in TOOLS]
    for g in sorted(guides, key=lambda g: g["published"], reverse=True):
        items.append({"t": g["title"], "u": "/guides/" + g["slug"], "k": (g["title"] + " " + g["description"] + " " + g["category"]).lower()})
    open(os.path.join(OUT, "search-index.json"), "w", encoding="utf-8").write(json.dumps(items, ensure_ascii=False, separators=(",", ":")))


def check_sitemap():
    """Every top-level page in public/ must be listed in STATIC_PAGES in src/worker.js, which feeds the HTML site map (/sitemap) and sitemap.xml."""
    w = open(os.path.join(ROOT, "src", "worker.js"), encoding="utf-8").read()
    listed = set(re.findall(r'\["(/[a-z0-9-]*)", "', w[w.index("const STATIC_PAGES"):w.index("async function siteMapPage")]))
    missing = []
    for f in sorted(os.listdir(os.path.join(ROOT, "public"))):
        if not f.endswith(".html") or f == "admin.html":
            continue
        url = "/" if f == "index.html" else "/" + f[:-5]
        if url not in listed:
            missing.append(url)
    if missing:
        print("These pages are not on the site map. Add each one to STATIC_PAGES in src/worker.js:\n- " + "\n- ".join(missing))
        sys.exit(1)


def main():
    guides, errors = load()
    if errors:
        print("Fix these problems first:\n- " + "\n- ".join(errors))
        sys.exit(1)
    os.makedirs(OUT, exist_ok=True)
    keep = {g["slug"] + ".html" for g in guides} | {"index.html"}
    for f in os.listdir(OUT):
        if f.endswith(".html") and f not in keep:
            os.remove(os.path.join(OUT, f))
    for g in guides:
        open(os.path.join(OUT, g["slug"] + ".html"), "w", encoding="utf-8").write(page(g, guides))
    open(os.path.join(OUT, "index.html"), "w", encoding="utf-8").write(index(guides))
    p = os.path.join(ROOT, "public", "index.html")
    s = open(p, encoding="utf-8").read()
    block = home_block(guides)
    if "<!--guides-start-->" in s:
        s = re.sub(r"<!--guides-start-->.*?<!--guides-end-->", lambda m: block, s, flags=re.S)
    else:
        s = re.sub(r'<section class="wrap"><h2>Party planning guides</h2>.*?</ul></section>', lambda m: block, s, count=1, flags=re.S)
    open(p, "w", encoding="utf-8").write(s)
    search_index(guides)
    check_sitemap()
    bust_css()
    print(f"Built {len(guides)} guides.")


if __name__ == "__main__":
    main()
