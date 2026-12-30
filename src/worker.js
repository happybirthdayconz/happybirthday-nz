import SEED, { SEED_VERSION, ENRICH } from "./seed.js";
import { REGIONS } from "./regions.js";

const SITE = "https://happybirthday.co.nz";
const CATS = { cakes: "Cake shops and bakers", venues: "Party venues", entertainers: "Entertainers and kids' shows", supplies: "Party supplies and decorations", food: "Party food and catering" };
const AREAS = ["All of NZ", "Northland", "Auckland", "Waikato", "Bay of Plenty", "Gisborne", "Hawke’s Bay", "Taranaki", "Manawatū-Whanganui", "Wellington", "Tasman", "Nelson", "Marlborough", "West Coast", "Canterbury", "Otago", "Southland"];
const STATUSES = ["pending", "approved", "rejected"];
const CUISINES = ["Indian", "Chinese", "Pacific Island", "Māori (hāngī)", "Italian and pizza", "Mediterranean", "BBQ and spit roast", "Grazing and platters", "Thai", "Japanese", "Burgers and fast food", "Desserts and sweets", "Other"]; // optional tag, food and catering listings only

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...h } });
const now = () => Math.floor(Date.now() / 1000);
const slugify = (s) => String(s).toLowerCase().replace(/['’]/g, "").replace(/&/g, " and ").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "listing";

/* ---------- database setup (runs once, then seeds the starting listings) ---------- */
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS listings (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL, area TEXT NOT NULL, city TEXT DEFAULT '', description TEXT NOT NULL, website TEXT DEFAULT '', phone TEXT DEFAULT '', address TEXT DEFAULT '', email TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status)",
  "CREATE TABLE IF NOT EXISTS rate_events (k TEXT, ts INTEGER)",
  "CREATE TABLE IF NOT EXISTS removed (slug TEXT PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS admin_codes (hash TEXT, exp INTEGER)",
  "CREATE TABLE IF NOT EXISTS admin_sessions (hash TEXT PRIMARY KEY, exp INTEGER)",
  "CREATE TABLE IF NOT EXISTS listing_events (slug TEXT, day TEXT, type TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (slug, day, type))",
  "CREATE TABLE IF NOT EXISTS listing_views (slug TEXT, day TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (slug, day))",
  "CREATE TABLE IF NOT EXISTS featured (slug TEXT PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS listing_extra (slug TEXT PRIMARY KEY, long_desc TEXT DEFAULT '', hours TEXT DEFAULT '', facebook TEXT DEFAULT '', instagram TEXT DEFAULT '')",
  "CREATE TABLE IF NOT EXISTS listing_photos (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS idx_photos_slug ON listing_photos (slug)",
  "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, topic TEXT, message TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)"
];
let ready;
function init(env) {
  ready ||= (async () => {
    await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q)));
    // migration from the Auckland-only version: add a town/suburb column and move old areas into regions
    const cols = (await env.DB.prepare("PRAGMA table_info(listings)").all()).results;
    if (!cols.some((c) => c.name === "city")) await env.DB.prepare("ALTER TABLE listings ADD COLUMN city TEXT DEFAULT ''").run();
    if (!cols.some((c) => c.name === "cuisine")) await env.DB.prepare("ALTER TABLE listings ADD COLUMN cuisine TEXT DEFAULT ''").run();
    const fcols = (await env.DB.prepare("PRAGMA table_info(featured)").all()).results;
    if (!fcols.some((c) => c.name === "until")) await env.DB.prepare("ALTER TABLE featured ADD COLUMN until TEXT").run();
    if (!fcols.some((c) => c.name === "emailed")) await env.DB.prepare("ALTER TABLE featured ADD COLUMN emailed TEXT").run();
    await env.DB.batch([
      env.DB.prepare("UPDATE listings SET area='All of NZ' WHERE name='The Party Room' AND area='All Auckland'"),
      env.DB.prepare("UPDATE listings SET city=area, area='Auckland' WHERE area IN ('Auckland Central','North Shore','West Auckland','South Auckland','East Auckland')"),
      env.DB.prepare("UPDATE listings SET area='Auckland' WHERE area='All Auckland'")
    ]);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)").run();
    const seen = await env.DB.prepare("SELECT v FROM meta WHERE k='seed_version'").first();
    if (!seen || seen.v !== String(SEED_VERSION)) {
      const gone = new Set((await env.DB.prepare("SELECT slug FROM removed").all()).results.map((x) => x.slug));
      const rows = SEED.filter((s) => !gone.has(slugify(s.name))).map((s) => env.DB.prepare("INSERT OR IGNORE INTO listings (slug,name,category,area,city,description,website,phone,address,status,cuisine) VALUES (?,?,?,?,?,?,?,?,?,'approved',?)").bind(slugify(s.name), s.name, s.category, s.area, s.city || "", s.description, s.website || "", s.phone || "", s.address || "", s.cuisine || ""));
      for (let i = 0; i < rows.length; i += 40) await env.DB.batch(rows.slice(i, i + 40));
      const cu = SEED.filter((x) => x.cuisine && !gone.has(slugify(x.name))).map((x) => env.DB.prepare("UPDATE listings SET cuisine=? WHERE slug=? AND (cuisine IS NULL OR cuisine='')").bind(x.cuisine, slugify(x.name)));
      for (let i = 0; i < cu.length; i += 40) await env.DB.batch(cu.slice(i, i + 40));
      try {
        const en = Object.entries(ENRICH).filter(([k]) => !gone.has(k)).map(([k, [o, n]]) => env.DB.prepare("UPDATE listings SET description=? WHERE slug=? AND description=?").bind(n, k, o));
        for (let i = 0; i < en.length; i += 40) await env.DB.batch(en.slice(i, i + 40));
      } catch (e) { /* description updates are optional and must never stop the site loading */ }
      await env.DB.prepare("INSERT OR REPLACE INTO meta (k,v) VALUES ('seed_version',?)").bind(String(SEED_VERSION)).run();
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

/* ---------- rate limiting ---------- */
async function tooMany(env, key, max, windowSecs) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE k=? AND ts>?").bind(key, now() - windowSecs).first();
  return r.n >= max;
}
const note = (env, key) => env.DB.batch([
  env.DB.prepare("INSERT INTO rate_events (k,ts) VALUES (?,?)").bind(key, now()),
  env.DB.prepare("DELETE FROM rate_events WHERE ts<?").bind(now() - 86400)
]);

/* ---------- public API ---------- */
// A listing is "featured" while its supporter year is current (until date in the future), or with no end date if set by hand.
const PAID = "(f.slug IS NOT NULL AND (f.until IS NULL OR f.until>=date('now')))";
async function listings(env) {
  const { results } = await env.DB.prepare(`SELECT l.slug,l.name,l.category,l.area,l.city,l.cuisine,l.description,l.website,l.phone,l.address,${PAID} AS featured FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.status='approved' ORDER BY l.name COLLATE NOCASE`).all();
  return json(results, 200, { "Cache-Control": "public, max-age=60" });
}


// Popular listings: paid or hand-picked "featured" listings first, then the most-viewed in the last 30 days.
async function popular(env) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT l.slug,l.name,l.category,l.area,l.city,l.description, ${PAID} AS featured, COALESCE(v.t,0) AS views FROM listings l LEFT JOIN featured f ON f.slug=l.slug LEFT JOIN (SELECT slug, SUM(n) AS t FROM listing_events WHERE type='view' AND day>=? GROUP BY slug) v ON v.slug=l.slug WHERE l.status='approved' AND (${PAID} OR COALESCE(v.t,0)>0) ORDER BY featured DESC, views DESC, l.name COLLATE NOCASE LIMIT 3`
  ).bind(since).all();
  return json(results.map(({ views, ...r }) => r), 200, { "Cache-Control": "public, max-age=300" });
}
const BOT = /bot|crawl|spider|slurp|preview|fetch|monitor|curl|wget|python|axios|headless|lighthouse|facebookexternalhit|embed/i;
async function countView(request, env, slug) {
  try {
    if (BOT.test(request.headers.get("User-Agent") || "")) return;
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const key = "view:" + slug + ":" + ip;
    if (await tooMany(env, key, 1, 86400)) return; // count each visitor once per listing per day
    await note(env, key);
    await recordEvent(env, slug, "view");
  } catch (e) { console.error("view count failed", e); }
}


const EVENT_TYPES = ["card", "website", "phone"];
const recordEvent = (env, slug, type) => env.DB.prepare("INSERT INTO listing_events (slug,day,type,n) VALUES (?,?,?,1) ON CONFLICT(slug,day,type) DO UPDATE SET n=n+1").bind(slug, new Date().toISOString().slice(0, 10), type).run();
// Clicks on listing links (sent by /track.js). One click per visitor, listing and type per hour; bots are ignored.
async function track(request, env) {
  try {
    if (BOT.test(request.headers.get("User-Agent") || "")) return json({ ok: true });
    const d = await request.json();
    const slug = String(d.slug || "").slice(0, 80), type = String(d.type || "");
    if (!slug || !EVENT_TYPES.includes(type)) return json({ ok: true });
    const key = "click:" + type + ":" + slug + ":" + (request.headers.get("CF-Connecting-IP") || "unknown");
    if (await tooMany(env, key, 1, 3600)) return json({ ok: true });
    const l = await env.DB.prepare("SELECT 1 AS x FROM listings WHERE slug=? AND status='approved'").bind(slug).first();
    if (!l) return json({ ok: true });
    await note(env, key);
    await recordEvent(env, slug, type);
  } catch (e) { console.error("track failed", e); }
  return json({ ok: true });
}
async function adminStats(url, env) {
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "30", 10) || 0, 0), 3650);
  const since = days ? new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) : "0000-00-00";
  const { results } = await env.DB.prepare(
    "SELECT l.slug,l.name,l.category,l.area,l.city, COALESCE(SUM(CASE WHEN e.type='view' THEN e.n END),0) AS views, COALESCE(SUM(CASE WHEN e.type='card' THEN e.n END),0) AS card, COALESCE(SUM(CASE WHEN e.type='website' THEN e.n END),0) AS website, COALESCE(SUM(CASE WHEN e.type='phone' THEN e.n END),0) AS phone FROM listings l LEFT JOIN listing_events e ON e.slug=l.slug AND e.day>=? WHERE l.status='approved' GROUP BY l.slug ORDER BY views DESC, l.name COLLATE NOCASE"
  ).bind(since).all();
  const rows = results.map((r) => ({ ...r, clicks: r.card + r.website + r.phone }));
  rows.sort((a, b) => b.views + b.clicks - (a.views + a.clicks) || a.name.localeCompare(b.name));
  return json({ days, rows });
}

async function submit(request, env, ctx) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (d.company_url) return json({ ok: true }); // honeypot: bots fill this hidden field
  if (await tooMany(env, "sub:" + ip, 5, 3600)) return json({ error: "Too many submissions from your connection. Please try again later." }, 429);
  const c = (v, m) => String(v ?? "").trim().slice(0, m);
  const r = { name: c(d.name, 100), category: c(d.category, 20), area: c(d.area, 30), city: c(d.city, 60), description: c(d.description, 500), website: c(d.website, 200), phone: c(d.phone, 30), address: c(d.address, 150), email: c(d.email, 120), cuisine: c(d.cuisine, 30) };
  if (r.category !== "food" || !CUISINES.includes(r.cuisine)) r.cuisine = "";
  if (!r.name || !r.description) return json({ error: "Business name and description are required." }, 400);
  if (!CATS[r.category]) return json({ error: "Choose a category." }, 400);
  if (!AREAS.includes(r.area)) return json({ error: "Choose an area." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) return json({ error: "Enter a valid email address." }, 400);
  if (r.website && !/^https?:\/\//.test(r.website)) return json({ error: "Website must start with http:// or https://" }, 400);
  const res = await env.DB.prepare("INSERT INTO listings (name,category,area,city,description,website,phone,address,email,cuisine) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(r.name, r.category, r.area, r.city, r.description, r.website, r.phone, r.address, r.email, r.cuisine).run();
  const id = res.meta.last_row_id;
  await env.DB.prepare("UPDATE listings SET slug=? WHERE id=?").bind(slugify(r.name) + "-" + id, id).run();
  await note(env, "sub:" + ip);
  ctx.waitUntil(notify(env, r));
  return json({ ok: true });
}


/* ---------- contact form (stored in the database and emailed to NOTIFY_EMAIL) ---------- */
const TOPICS = ["Question", "Claim or update my listing", "Correct or remove a listing", "Advertising or partnership", "Other"];
async function contact(request, env, ctx) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (d.company_url) return json({ ok: true }); // honeypot
  if (await tooMany(env, "msg:" + ip, 5, 3600)) return json({ error: "Too many messages from your connection. Please try again later." }, 429);
  const c = (v, m) => String(v ?? "").trim().slice(0, m);
  const m = { name: c(d.name, 100), email: c(d.email, 120), topic: TOPICS.includes(d.topic) ? d.topic : "Other", message: c(d.message, 2000) };
  if (!m.name || m.message.length < 5) return json({ error: "Please enter your name and a message." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email)) return json({ error: "Enter a valid email address." }, 400);
  await env.DB.prepare("INSERT INTO messages (name,email,topic,message) VALUES (?,?,?,?)").bind(m.name, m.email, m.topic, m.message).run();
  await note(env, "msg:" + ip);
  ctx.waitUntil((async () => {
    if (!env.EMAIL || !env.NOTIFY_EMAIL) return;
    const one = (s) => String(s).replace(/[\r\n]+/g, " ");
    try {
      await env.EMAIL.send({ from: "notifications@happybirthday.co.nz", to: env.NOTIFY_EMAIL, subject: "Contact form: " + one(m.topic) + " from " + one(m.name).slice(0, 60), text: ["New message from the contact form.", "", "Name: " + one(m.name), "Email: " + one(m.email), "Topic: " + m.topic, "", m.message].join("\n") });
    } catch (e) { console.error("Contact email failed", e); }
  })());
  return json({ ok: true });
}

/* ---------- email alert for new submissions (needs the EMAIL binding and a NOTIFY_EMAIL secret) ---------- */
async function notify(env, r) {
  if (!env.EMAIL || !env.NOTIFY_EMAIL) return;
  const one = (s) => String(s).replace(/[\r\n]+/g, " ");
  try {
    await env.EMAIL.send({
      from: "notifications@happybirthday.co.nz",
      to: env.NOTIFY_EMAIL,
      subject: "New listing to review: " + one(r.name).slice(0, 80),
      text: ["A new listing was submitted and is waiting for approval.", "", "Name: " + one(r.name), "Category: " + (CATS[r.category] || r.category), "Region: " + r.area + (r.city ? " (" + one(r.city) + ")" : ""), "Description: " + one(r.description), "Website: " + one(r.website), "Phone: " + one(r.phone), "Address: " + one(r.address), "Submitted by: " + one(r.email), "", "Review it here: " + SITE + "/admin.html"].join("\n")
    });
  } catch (e) {
    console.error("Notification email failed", e);
  }
}

/* ---------- admin API (password is a Worker secret called ADMIN_PASSWORD) ---------- */
async function same(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}
/* Two-step admin login: password, then a 6-digit code emailed to NOTIFY_EMAIL. A successful login returns a session token that lasts 8 hours.
   Emergency switch: set a plain variable ADMIN_2FA to "off" in Cloudflare to go back to password-only login. */
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ipOf = (request) => request.headers.get("CF-Connecting-IP") || "unknown";
const twoStepOn = (env) => env.ADMIN_2FA !== "off" && env.EMAIL && env.NOTIFY_EMAIL;
async function newSession(env) {
  const token = hex(32);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO admin_sessions (hash,exp) VALUES (?,?)").bind(await sha(token), now() + 8 * 3600),
    env.DB.prepare("DELETE FROM admin_sessions WHERE exp<?").bind(now())
  ]);
  return token;
}
async function adminLogin(request, env, step) {
  if (!env.ADMIN_PASSWORD) return json({ error: "Admin is not set up yet." }, 503);
  const ip = ipOf(request), key = "login:" + ip;
  if (await tooMany(env, key, 10, 900)) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!(await same(String(d.password || ""), env.ADMIN_PASSWORD))) { await note(env, key); return json({ error: "Wrong password." }, 401); }
  if (!twoStepOn(env)) return json({ token: await newSession(env) });
  if (step === "code") {
    if (await tooMany(env, "code:" + ip, 5, 3600)) return json({ error: "Too many codes requested. Try again later." }, 429);
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    await env.DB.batch([env.DB.prepare("DELETE FROM admin_codes"), env.DB.prepare("INSERT INTO admin_codes (hash,exp) VALUES (?,?)").bind(await sha(code), now() + 600)]);
    await note(env, "code:" + ip);
    try {
      await env.EMAIL.send({ from: "notifications@happybirthday.co.nz", to: env.NOTIFY_EMAIL, subject: "Your admin login code", text: `Your Happy Birthday NZ admin login code is ${code}\n\nIt works for 10 minutes. If you did not try to sign in, ignore this email and consider changing your admin password.` });
    } catch (e) { console.error("Admin code email failed", e); return json({ error: "Could not send the code email. Please try again." }, 502); }
    return json({ sent: true });
  }
  // step === "verify"
  if (await tooMany(env, "codefail:all", 10, 900)) return json({ error: "Too many wrong codes. Try again in 15 minutes." }, 429);
  const row = await env.DB.prepare("SELECT hash,exp FROM admin_codes LIMIT 1").first();
  const ok = row && row.exp > now() && (await same(await sha(String(d.code || "").trim()), row.hash));
  if (!ok) { await note(env, "codefail:all"); await note(env, key); return json({ error: "That code is wrong or has expired." }, 401); }
  await env.DB.prepare("DELETE FROM admin_codes").run();
  return json({ token: await newSession(env) });
}
async function admin(request, env, run) {
  if (!env.ADMIN_PASSWORD) return json({ error: "Admin is not set up yet." }, 503);
  const key = "login:" + ipOf(request);
  if (await tooMany(env, key, 10, 900)) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const s = given ? await env.DB.prepare("SELECT 1 AS x FROM admin_sessions WHERE hash=? AND exp>?").bind(await sha(given), now()).first() : null;
  const okPassword = !twoStepOn(env) && (await same(given, env.ADMIN_PASSWORD));
  if (!s && !okPassword) { await note(env, key); return json({ error: "Please sign in again." }, 401); }
  return run();
}
async function adminList(url, env) {
  const s = url.searchParams.get("status");
  if (!STATUSES.includes(s)) return json({ error: "Bad status." }, 400);
  const { results } = await env.DB.prepare("SELECT l.id,l.name,l.category,l.area,l.city,l.cuisine,l.description,l.website,l.phone,l.address,l.email,l.status,l.created_at,f.until,f.emailed,(f.slug IS NOT NULL) AS isfeat FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.status=? ORDER BY l.id DESC LIMIT 200").bind(s).all();
  return json(results);
}
async function adminCounts(env) {
  const { results } = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM listings GROUP BY status").all();
  const o = { pending: 0, approved: 0, rejected: 0 };
  for (const r of results) o[r.status] = r.n;
  return json(o);
}
async function adminDelete(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!Number.isInteger(d.id)) return json({ error: "Bad request." }, 400);
  const row = await env.DB.prepare("SELECT slug FROM listings WHERE id=?").bind(d.id).first();
  if (!row) return json({ error: "Listing not found." }, 404);
  const ops = [env.DB.prepare("DELETE FROM listings WHERE id=?").bind(d.id)];
  if (row.slug) ops.unshift(env.DB.prepare("INSERT OR IGNORE INTO removed (slug) VALUES (?)").bind(row.slug), env.DB.prepare("DELETE FROM featured WHERE slug=?").bind(row.slug), env.DB.prepare("DELETE FROM listing_extra WHERE slug=?").bind(row.slug), env.DB.prepare("DELETE FROM listing_photos WHERE slug=?").bind(row.slug)); // "removed" stops starting listings coming back later
  await env.DB.batch(ops);
  return json({ ok: true });
}
async function adminStatus(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!STATUSES.includes(d.status) || !Number.isInteger(d.id)) return json({ error: "Bad request." }, 400);
  await env.DB.prepare("UPDATE listings SET status=? WHERE id=?").bind(d.status, d.id).run();
  return json({ ok: true });
}

// Admin: tick or untick "instructions email sent" for a supporter.
async function adminEmailed(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const slug = await slugOf(env, d.id);
  if (!slug) return json({ error: "Not found." }, 404);
  const v = d.sent ? new Date().toISOString().slice(0, 10) : null;
  await env.DB.prepare("UPDATE featured SET emailed=? WHERE slug=?").bind(v, slug).run();
  return json({ ok: true, emailed: v });
}
// Admin: mark a listing as an early supporter for one year (adds to any time still remaining), or remove it.
async function adminFeature(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!Number.isInteger(d.id) || !["paid", "clear"].includes(d.action)) return json({ error: "Bad request." }, 400);
  const row = await env.DB.prepare("SELECT slug FROM listings WHERE id=?").bind(d.id).first();
  if (!row) return json({ error: "Not found." }, 404);
  if (d.action === "clear") { await env.DB.prepare("DELETE FROM featured WHERE slug=?").bind(row.slug).run(); return json({ ok: true }); }
  const cur = await env.DB.prepare("SELECT until FROM featured WHERE slug=?").bind(row.slug).first();
  const today = new Date().toISOString().slice(0, 10);
  const base = cur && cur.until && cur.until > today ? cur.until : today;
  const t = new Date(base + "T00:00:00Z"); t.setUTCFullYear(t.getUTCFullYear() + 1);
  const until = t.toISOString().slice(0, 10);
  await env.DB.prepare("INSERT INTO featured (slug, until) VALUES (?,?) ON CONFLICT(slug) DO UPDATE SET until=excluded.until").bind(row.slug, until).run();
  return json({ ok: true, until });
}

/* ---------- supporter details: photos, longer description, hours, social links; email instructions ---------- */
const MAX_PHOTOS = 5, MAX_PHOTO_BYTES = 400000;
async function slugOf(env, id) {
  if (!Number.isInteger(id)) return null;
  const r = await env.DB.prepare("SELECT slug FROM listings WHERE id=?").bind(id).first();
  return r && r.slug ? r.slug : null;
}
async function adminExtraGet(url, env) {
  const slug = await slugOf(env, Number(url.searchParams.get("id")));
  if (!slug) return json({ error: "Not found." }, 404);
  const x = (await env.DB.prepare("SELECT long_desc,hours,facebook,instagram FROM listing_extra WHERE slug=?").bind(slug).first()) || { long_desc: "", hours: "", facebook: "", instagram: "" };
  const ph = (await env.DB.prepare("SELECT id FROM listing_photos WHERE slug=? ORDER BY id").bind(slug).all()).results.map((r) => r.id);
  return json({ ...x, photos: ph, max: MAX_PHOTOS });
}
async function adminExtraSave(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const slug = await slugOf(env, d.id);
  if (!slug) return json({ error: "Not found." }, 404);
  const c = (v, m) => String(v ?? "").trim().slice(0, m);
  const link = (v) => { const t = c(v, 200); if (!t) return ""; try { const u = new URL(t); return u.protocol === "https:" ? u.href : null; } catch { return null; } };
  const fb = link(d.facebook), ig = link(d.instagram);
  if (fb === null || ig === null) return json({ error: "Facebook and Instagram links must start with https://" }, 400);
  await env.DB.prepare("INSERT OR REPLACE INTO listing_extra (slug,long_desc,hours,facebook,instagram) VALUES (?,?,?,?,?)").bind(slug, c(d.long_desc, 1500), c(d.hours, 300), fb, ig).run();
  return json({ ok: true });
}
async function adminPhotoAdd(request, env, url) {
  const slug = await slugOf(env, Number(url.searchParams.get("id")));
  if (!slug) return json({ error: "Not found." }, 404);
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM listing_photos WHERE slug=?").bind(slug).first()).n;
  if (n >= MAX_PHOTOS) return json({ error: "That listing already has " + MAX_PHOTOS + " photos. Delete one first." }, 400);
  const buf = await request.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b.length < 1000 || b.length > MAX_PHOTO_BYTES) return json({ error: "Photo is the wrong size." }, 400);
  if (!(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) return json({ error: "Only JPEG photos are accepted." }, 400);
  const r = await env.DB.prepare("INSERT INTO listing_photos (slug,data) VALUES (?,?)").bind(slug, buf).run();
  return json({ ok: true, id: r.meta.last_row_id });
}
async function adminPhotoDelete(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!Number.isInteger(d.photo)) return json({ error: "Bad request." }, 400);
  await env.DB.prepare("DELETE FROM listing_photos WHERE id=?").bind(d.photo).run();
  return json({ ok: true });
}
async function photo(id, env) {
  const r = /^\d{1,9}$/.test(id) ? await env.DB.prepare("SELECT data FROM listing_photos WHERE id=?").bind(Number(id)).first() : null;
  if (!r) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(r.data), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" } });
}
function supporterEmail(l, until, to) {
  const lines = [
    "Hi,", "",
    "Thank you for becoming an early supporter of HappyBirthday.co.nz. Your listing for \"" + l.name + "\" is now highlighted" + (until ? " until " + until : "") + ".", "",
    "To finish your page, please reply to this email with the following. Everything is optional, and you can send just some of it.", "",
    "1. PHOTOS (up to " + MAX_PHOTOS + ")",
    "   - JPEG or PNG, landscape if possible, at least 1000 pixels wide.",
    "   - Photos of your products, venue or work are best.",
    "   - Please do not send photos with identifiable children in them unless you have the parents' permission.",
    "   - By sending photos you confirm that they are yours, or that you have permission to use them, and that we may show them on our site.", "",
    "2. A LONGER DESCRIPTION (up to about 1,500 characters)",
    "   What you offer, who it suits, how far you travel or deliver, and how much notice you need. Please keep prices out unless you are happy to keep them updated.", "",
    "3. OPENING HOURS OR AVAILABILITY (one or two lines)", "",
    "4. YOUR FACEBOOK AND INSTAGRAM LINKS (optional)", "",
    "We will add these to your page and let you know when they are live. We may shorten or tidy the wording, and we will not add anything that looks inaccurate.", "",
    "To change your phone number, website or address, just tell us in your reply.", "",
    "Your highlight runs for 12 months. We will email you before it ends so you can choose whether to renew.", "",
    "Please never send us card numbers or passwords.", "",
    "Thanks again,", "HappyBirthday.co.nz"
  ];
  return { subject: "Your HappyBirthday.co.nz early supporter listing: send us your photos", text: lines.join("\n"), to };
}
async function adminSendInstructions(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const to = String(d.to || "").trim().slice(0, 120);
  if (!/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(to)) return json({ error: "Enter one valid email address." }, 400);
  const l = Number.isInteger(d.id) ? await env.DB.prepare("SELECT l.name,l.slug,f.until FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.id=?").bind(d.id).first() : null;
  if (!l) return json({ error: "Listing not found." }, 404);
  const m = supporterEmail(l, l.until, to);
  if (!env.EMAIL) return json({ error: "Email sending is not set up.", subject: m.subject, text: m.text }, 502);
  try {
    const msg = { from: "notifications@happybirthday.co.nz", to, subject: m.subject, text: m.text };
    try {
      if (env.NOTIFY_EMAIL) await env.EMAIL.send({ ...msg, replyTo: env.NOTIFY_EMAIL }); // replies come to the owner
      else await env.EMAIL.send(msg);
    } catch (e1) {
      console.error("Send with reply-to failed, retrying without", e1);
      await env.EMAIL.send(msg);
    }
    await env.DB.prepare("UPDATE featured SET emailed=? WHERE slug=?").bind(new Date().toISOString().slice(0, 10), l.slug).run();
    return json({ ok: true });
  } catch (e) {
    console.error("Supporter email failed", e);
    return json({ error: "The email could not be sent from the site (it may only be allowed to email your own address). Reason: " + String((e && e.message) || e).slice(0, 200), subject: m.subject, text: m.text }, 502);
  }
}

/* ---------- server-rendered pages ---------- */
const HEAD = '<meta charset="utf-8"><script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({\'gtm.start\':new Date().getTime(),event:\'gtm.js\'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!=\'dataLayer\'?\'&l=\'+l:\'\';j.async=true;j.src=\'https://www.googletagmanager.com/gtm.js?id=\'+i+dl;f.parentNode.insertBefore(j,f);})(window,document,\'script\',\'dataLayer\',\'GTM-KD7LKPSB\');</script><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&family=Plus+Jakarta+Sans:wght@400;600;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/style.css?v=4ecd63ee"><script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6290013689261991" crossorigin="anonymous"></script>';
const HEADER = '<header class="top"><div class="wrap"><a class="logo" href="/"><img src="/logo-mark.svg" alt="" width="38" height="38"><span class="lt">Happy<b>Birthday</b>.co.nz</span></a><nav class="nav"><a href="/regions/">Regions</a><a href="/guides/">Guides</a><details class="dd"><summary>Party tools</summary><div class="ddm"><a href="/planner">Party planner</a><a href="/games">Party games</a><a href="/songs">Happy Birthday song</a><a href="/guides/?q=card">Card messages</a><a href="/calendar">School and public holidays</a><a href="/shortlist">My shortlist</a></div></details><script>document.addEventListener("click",function(e){var d=document.querySelector(".dd");if(d&&!d.contains(e.target))d.removeAttribute("open")})</script><a href="/about">About</a><a class="btn" href="/submit">Add your business</a></nav></div></header>';
const FOOTER = '<footer><div class="wrap foot"><span>&copy; Happy Birthday NZ</span><a href="/regions/">Regions</a><a href="/guides/">Guides</a><a href="/cakes">Cakes</a><a href="/venues">Venues</a><a href="/entertainers">Entertainers</a><a href="/supplies">Supplies</a><a href="/food">Food</a><a href="/planner">Planner</a><a href="/games">Games</a><a href="/calendar">Calendar</a><a href="/shortlist">Shortlist</a><a href="/resources">Schools and groups</a><a href="/sitemap">Site map</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/disclaimer">Disclaimer</a></div></footer>';
const ogTags = (title, desc, extra) => {
  const m = extra.match(/rel="canonical" href="([^"]+)"/);
  if (!m) return "";
  const a = (s) => esc(s);
  return `<meta property="og:title" content="${a(title)}"><meta property="og:description" content="${a(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="${m[1]}"><meta property="og:site_name" content="Happy Birthday NZ"><meta property="og:locale" content="en_NZ"><meta property="og:image" content="${SITE}/og.png"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${SITE}/og.png">`;
};
const html = (title, desc, body, extra = "", status = 200) => new Response(
  `<!doctype html><html lang="en-NZ"><head>${HEAD}<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">${extra}${ogTags(title, desc, extra)}</head><body><noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-KD7LKPSB" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>${HEADER}${body}${FOOTER}</body></html>`,
  { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" } });

async function detail(slug, env, request, ctx) {
  const l = await env.DB.prepare(`SELECT l.slug,l.name,l.category,l.area,l.city,l.cuisine,l.description,l.website,l.phone,l.address,${PAID} AS featured FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.slug=? AND l.status='approved'`).bind(slug).first();
  if (!l) return html("Listing not found | HappyBirthday.co.nz", "That listing could not be found.", '<main class="wrap prose"><h1>Listing not found</h1><p>It may have been removed. <a href="/">Browse all listings</a>.</p></main>', '<meta name="robots" content="noindex">', 404);
  if (request && ctx) ctx.waitUntil(countView(request, env, l.slug));
  const facts = [];
  if (l.address) facts.push(`<dt>Address</dt><dd>${esc(l.address)}</dd>`);
  if (l.phone) facts.push(`<dt>Phone</dt><dd><a href="tel:${esc(l.phone.replace(/[^0-9+]/g, ""))}" data-track="phone" data-slug="${esc(l.slug)}">${esc(l.phone)}</a></dd>`);
  if (/^https?:\/\//.test(l.website)) facts.push(`<dt>Website</dt><dd><a href="${esc(l.website)}" rel="noopener nofollow" target="_blank" data-track="website" data-slug="${esc(l.slug)}">${esc(l.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a></dd>`);
  const ld = { "@context": "https://schema.org", "@type": "LocalBusiness", name: l.name, description: l.description };
  if (l.website) ld.url = l.website;
  if (l.phone) ld.telephone = l.phone;
  if (l.address) ld.address = l.address;
  let extra2 = "";
  if (l.featured) {
    const x = await env.DB.prepare("SELECT long_desc,hours,facebook,instagram FROM listing_extra WHERE slug=?").bind(l.slug).first();
    const ph = (await env.DB.prepare("SELECT id FROM listing_photos WHERE slug=? ORDER BY id LIMIT 5").bind(l.slug).all()).results;
    if (ph.length) extra2 += `<div class="gallery">${ph.map((p, i) => `<img src="/photo/${p.id}" alt="${esc(l.name)} photo ${i + 1}" loading="lazy" decoding="async">`).join("")}</div>`;
    if (x && x.long_desc) extra2 += x.long_desc.split(/\n{2,}/).map((t) => `<p>${esc(t).replace(/\n/g, "<br>")}</p>`).join("");
    if (x && x.hours) extra2 += `<p><b>Hours or availability:</b> ${esc(x.hours)}</p>`;
    const soc = [["Facebook", x && x.facebook], ["Instagram", x && x.instagram]].filter(([, u]) => /^https:\/\//.test(u || ""));
    if (soc.length) extra2 += `<p>${soc.map(([n, u]) => `<a href="${esc(u)}" rel="noopener nofollow" target="_blank">${n}</a>`).join(" · ")}</p>`;
  }
  const body = `<main class="wrap detail"><p class="crumbs"><a href="/">All listings</a>${REGIONS.find((x) => x.name === l.area) ? ` · <a href="/regions/${REGIONS.find((x) => x.name === l.area).slug}">${esc(l.area)}</a>` : ""}</p><article class="card big c-${esc(l.category)}${l.featured ? " feat" : ""}"><h1>${esc(l.name)}</h1>${l.featured ? '<span class="tag star">Early supporter</span>' : ""}<span class="tag">${esc(CATS[l.category])}</span>${l.cuisine ? `<span class="tag">${esc(l.cuisine)}</span>` : ""}<span class="tag">${esc((l.city ? l.city + ", " : "") + l.area)}</span><p>${esc(l.description)}</p>${extra2}${facts.length ? `<dl class="facts">${facts.join("")}</dl>` : ""}<div class="ad-slot" data-slot="listing"></div><p class="note">Is this your business? <a href="/contact?claim=${encodeURIComponent(l.slug)}" rel="nofollow">Claim this listing</a> to update the details, or ask us to remove it. <a href="/for-businesses">Find out about the early supporter listing</a>.</p></article></main><script src="/ads.js" defer></script><script src="/track.js?v=55184361" defer></script><script src="/shortlist.js?v=b9623313" defer></script>`;
  const extra = `<link rel="canonical" href="${SITE}/listing/${esc(l.slug)}"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
  return html(`${l.name} | ${CATS[l.category]} in ${l.area === "All of NZ" ? "New Zealand" : l.area}`, l.description.slice(0, 155), body, extra);
}



/* ---------- region + category pages, e.g. /regions/auckland/cakes (built from the listings) ---------- */
const MIN_INDEXABLE = 3; // pages with fewer local listings stay out of Google and the sitemap until the directory grows
const CAT_INFO = {
  cakes: { singular: "cake maker", intro: "Birthday cakes range from simple supermarket sponges to fully custom designs. Ordering from a local cake maker usually means better flavour and design choice, but popular makers book out weeks ahead.", ask: ["How far ahead do I need to order, and is there a deposit?", "How many people will the size I want serve?", "Can you cater for allergies or dietary needs, and how do you handle cross-contact in your kitchen?", "Do you deliver, or do I collect? How should I transport it?", "What does the quote include (design, flavour, extras, delivery)?"], guides: [["/guides/birthday-cake-ideas-by-age", "Birthday cake ideas by age"], ["/guides/allergy-friendly-birthday-party-food", "Allergy-friendly party food"]] },
  venues: { singular: "venue", intro: "A good party venue takes the setup, supervision and cleaning off your hands. Options include indoor play and activity centres, pools, halls, cafes and outdoor spaces, and the right one depends on the age of the guests and your budget.", ask: ["What is included in the price, and what costs extra?", "How long is the booking, and does it include setup and cleanup?", "What are the minimum and maximum numbers of children, and are adults charged?", "Can we bring our own food and cake, and is there a serving fee?", "What is the deposit and cancellation policy, including for bad weather?"], guides: [["/guides/plan-a-kids-birthday-party-nz", "How to plan a kids' birthday party"], ["/guides/birthday-party-venues-auckland", "How to choose a party venue"]] },
  entertainers: { singular: "entertainer", intro: "Entertainers, from magicians and face painters to character performers and activity hosts, give a party a highlight and keep children occupied. Check that the act suits the age group and the space you have.", ask: ["What age group is the show best for, and how long does it run?", "How much space, power and setup time do you need?", "What do you charge, and what are the travel and cancellation terms?", "Do you have insurance, and are your staff police vetted where relevant?", "Can you adapt the act for a mixed-age group?"], guides: [["/guides/plan-a-kids-birthday-party-nz", "How to plan a kids' birthday party"], ["/guides/birthday-party-on-a-budget-nz", "Party on a budget"]] },
  supplies: { singular: "party supplier", intro: "Party supply and hire businesses sell or rent decorations, balloons, tableware, bouncy castles, tables and chairs and more. Hiring is often cheaper than buying for one-off items.", ask: ["Is the item for hire or for sale, and what is the hire period?", "Is delivery, setup and pick-up included, and what does it cost?", "What is the deposit, and what happens if something is damaged?", "What is the cancellation policy if the weather is bad?", "How far ahead should I book for a weekend?"], guides: [["/guides/birthday-party-on-a-budget-nz", "Party on a budget"], ["/guides/wet-weather-backup-plan-birthday-party-nz", "Wet-weather backup plan"]] },
  food: { singular: "caterer", intro: "Party food and catering saves you hours in the kitchen. Look for platters and party packs that are easy for children to eat, and ask about allergens before you order.", ask: ["What are the minimum order and the lead time?", "Can you cater for allergies and dietary needs, and how do you manage cross-contact?", "Is delivery available, or is it collect only?", "How many children does each platter or pack feed?", "How should the food be stored until serving?"], guides: [["/guides/allergy-friendly-birthday-party-food", "Allergy-friendly party food"], ["/guides/plan-a-kids-birthday-party-nz", "How to plan a kids' birthday party"]] }
};
const REGION_CATS = Object.keys(CAT_INFO);

function crumbLd(items) {
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map(([name, url], i) => ({ "@type": "ListItem", position: i + 1, name, item: url })) }).replace(/</g, "\\u003c")}</script>`;
}
async function regionCategoryPage(regionSlug, cat, env) {
  const r = REGIONS.find((x) => x.slug === regionSlug), info = CAT_INFO[cat];
  if (!r || !info) return html("Page not found | HappyBirthday.co.nz", "That page could not be found.", '<main class="wrap prose"><h1>Page not found</h1><p><a href="/regions/">See all regions</a>.</p></main>', '<meta name="robots" content="noindex">', 404);
  const { results } = await env.DB.prepare(`SELECT l.slug,l.name,l.category,l.area,l.city,l.description,${PAID} AS featured FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.status='approved' AND l.category=? AND (l.area=? OR l.area='All of NZ') ORDER BY l.name COLLATE NOCASE`).bind(cat, r.name).all();
  const local = results.filter((x) => x.area === r.name), national = results.filter((x) => x.area !== r.name);
  const label = CATS[cat], url = `${SITE}/regions/${r.slug}/${cat}`, indexable = local.length >= MIN_INDEXABLE;
  const card = (x) => `<article class="card c-${esc(x.category)}${x.featured ? " feat" : ""}"><h3><a href="/listing/${esc(x.slug)}" data-track="card" data-slug="${esc(x.slug)}">${esc(x.name)}</a></h3>${x.featured ? '<span class="tag star">Early supporter</span>' : ""}${x.city ? `<span class="tag" style="background:#fff;color:var(--ink)">${esc(x.city)}</span>` : ""}<p>${esc(x.description)}</p></article>`;
  const towns = [...new Set(local.map((x) => x.city).filter(Boolean))].sort();
  const lead = local.length
    ? `We list ${local.length} ${info.singular}${local.length === 1 ? "" : "s"} in ${esc(r.name)}${towns.length ? `, including in ${esc(towns.slice(0, 6).join(", "))}` : ""}.`
    : `We don't have any ${esc(label.toLowerCase())} listed in ${esc(r.name)} yet.`;
  const dn = local.filter((x) => /deliver|online|nationwide|mobile|travel/i.test(x.description || "")).length;
  const deliv = local.length >= 2 && dn ? `<p>${dn} of the ${local.length} ${esc(label.toLowerCase())} listed here mention delivery, online ordering or travelling to you, so check whether they cover your suburb in ${esc(r.name)} before you book.</p>` : "";
  const others = REGION_CATS.filter((c) => c !== cat).map((c) => `<a href="/regions/${r.slug}/${c}">${esc(CATS[c])}</a>`).join(" · ");
  const ld = (local.length ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "ItemList", name: `${label} in ${r.name}`, itemListElement: local.map((x, i) => ({ "@type": "ListItem", position: i + 1, name: x.name, url: `${SITE}/listing/${x.slug}` })) }).replace(/</g, "\\u003c")}</script>` : "") + crumbLd([["Home", SITE + "/"], ["Regions", SITE + "/regions/"], [r.name, `${SITE}/regions/${r.slug}`], [label, url]]);
  const body = `<main class="wrap prose wide"><p class="crumbs"><a href="/regions/">All regions</a> · <a href="/regions/${r.slug}">${esc(r.name)}</a></p><h1>${esc(label)} in ${esc(r.name)}</h1><p class="lead">${lead} ${esc(info.intro)}</p>${deliv}
${local.length ? `<div class="grid">${local.map(card).join("")}</div>` : `<div class="empty"><h3>No listings yet</h3><p>Run a ${esc(info.singular)} business in ${esc(r.name)}? <a href="/submit">Add your free listing</a>.</p></div>`}
${national.length ? `<h2>Also available across New Zealand</h2><div class="grid">${national.map(card).join("")}</div>` : ""}
<h2>Questions to ask before you book</h2><ul>${info.ask.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>
${["venues", "entertainers"].includes(cat) ? `<h2>Planning tip for ${esc(r.name)}</h2><p>${esc(r.tip)}</p>` : ""}
<div class="ad-slot" data-slot="listing"></div>
<h2>More guides</h2><ul>${info.guides.map(([h, n]) => `<li><a href="${h}">${esc(n)}</a></li>`).join("")}</ul>
<h2>Other things in ${esc(r.name)}</h2><p class="others">${others}</p>
<p class="note">Details change, so check with each business before you book. See our <a href="/disclaimer">disclaimer</a>.</p></main><script src="/ads.js" defer></script><script src="/track.js?v=55184361" defer></script><script src="/shortlist.js?v=b9623313" defer></script>`;
  const title = `${label} in ${r.name} | HappyBirthday.co.nz`;
  const desc = `${local.length ? `${local.length} ${label.toLowerCase()} listed in ${r.name}. ` : ""}Find ${label.toLowerCase()} for birthday parties in ${r.name}, with questions to ask before you book.`.slice(0, 160);
  const extra = (indexable ? `<link rel="canonical" href="${url}">` : '<meta name="robots" content="noindex,follow">') + ld;
  return html(title, desc, body, extra);
}

async function regionIndex() {
  const body = `<main class="wrap prose"><h1>Birthday parties by region</h1><p class="lead">Pick your part of New Zealand to see party venues, cake makers, entertainers, supplies and food near you.</p><ul class="guides">${REGIONS.map((r) => `<li><a href="/regions/${r.slug}"><b>${esc(r.name)}</b></a><br><span>${esc(r.intro.split(". ")[0])}.</span></li>`).join("")}</ul></main>`;
  return html("Birthday party businesses by region | HappyBirthday.co.nz", "Find birthday party venues, cake makers, entertainers, supplies and party food in every region of New Zealand.", body, `<link rel="canonical" href="${SITE}/regions/">`);
}

async function regionPage(slug, env) {
  const r = REGIONS.find((x) => x.slug === slug);
  if (!r) return html("Region not found | HappyBirthday.co.nz", "That region could not be found.", '<main class="wrap prose"><h1>Region not found</h1><p><a href="/regions/">See all regions</a>.</p></main>', '<meta name="robots" content="noindex">', 404);
  const { results } = await env.DB.prepare(`SELECT l.slug,l.name,l.category,l.area,l.city,l.description,${PAID} AS featured FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.status='approved' AND (l.area=? OR l.area='All of NZ') ORDER BY l.name COLLATE NOCASE`).bind(r.name).all();
  const local = results.filter((x) => x.area === r.name), national = results.filter((x) => x.area !== r.name);
  const card = (x) => `<article class="card c-${esc(x.category)}${x.featured ? " feat" : ""}"><h3><a href="/listing/${esc(x.slug)}" data-track="card" data-slug="${esc(x.slug)}">${esc(x.name)}</a></h3><span class="tag">${esc(CATS[x.category])}</span>${x.featured ? '<span class="tag star">Early supporter</span>' : ""}${x.city ? `<span class="tag" style="background:#fff;color:var(--ink)">${esc(x.city)}</span>` : ""}<p>${esc(x.description)}</p></article>`;
  const groups = Object.entries(CATS).map(([k, label]) => { const g = local.filter((x) => x.category === k); return g.length ? `<h3 class="grp">${esc(label)}</h3><div class="grid">${g.map(card).join("")}</div>` : ""; }).join("");
  const listings = local.length ? groups : `<div class="empty"><h3>No listings in ${esc(r.name)} yet</h3><p>Run a birthday business here? <a href="/submit">Add your free listing</a> and be the first.</p></div>`;
  const catLinks = Object.keys(CAT_INFO).map((c) => { const n = local.filter((x) => x.category === c).length; return n ? `<a href="/regions/${r.slug}/${c}">${esc(CATS[c])} (${n})</a>` : ""; }).filter(Boolean).join(" · ");
  const nat = national.length ? `<h2>Available across New Zealand</h2><p>These businesses serve ${esc(r.name)} as well as the rest of the country.</p><div class="grid">${national.map(card).join("")}</div>` : "";
  const others = REGIONS.filter((x) => x.slug !== r.slug).map((x) => `<a href="/regions/${x.slug}">${esc(x.name)}</a>`).join(" · ");
  const body = `<main class="wrap prose wide"><p class="crumbs"><a href="/regions/">All regions</a></p><h1>Birthday parties in ${esc(r.name)}</h1><p class="lead">${esc(r.intro)}</p><h2>Party ideas in ${esc(r.name)}</h2><ul>${r.ideas.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><h2>Planning tip</h2><p>${esc(r.tip)}</p><h2>Businesses in ${esc(r.name)}</h2>${catLinks ? `<p class="others">Browse by type: ${catLinks}</p>` : ""}${listings}${nat}<div class="ad-slot" data-slot="listing"></div><p class="note">See also our <a href="/guides/plan-a-kids-birthday-party-nz">guide to planning a kids’ party</a>. Details change, so check with each business before you book.</p><h2>Other regions</h2><p class="others">${others}</p></main><script src="/ads.js" defer></script><script src="/track.js?v=55184361" defer></script><script src="/shortlist.js?v=b9623313" defer></script>`;
  return html(`Birthday parties in ${r.name} | Venues, cakes and entertainers`, `${r.intro}`.slice(0, 155), body, `<link rel="canonical" href="${SITE}/regions/${r.slug}">` + crumbLd([["Home", SITE + "/"], ["Regions", SITE + "/regions/"], [r.name, `${SITE}/regions/${r.slug}`]]));
}

/* ---------- national category pages, e.g. /cakes (every approved listing in the category) ---------- */
const CAT_PAGES = {
  cakes: { h1: "Birthday cake makers and bakers in NZ", title: "Birthday cake makers and bakers in NZ" },
  venues: { h1: "Birthday party venues in NZ", title: "Birthday party venues in NZ" },
  entertainers: { h1: "Kids' party entertainers in NZ", title: "Kids' party entertainers in NZ" },
  supplies: { h1: "Party supplies, decorations and hire in NZ", title: "Party supplies and hire in NZ" },
  food: { h1: "Party food and catering in NZ", title: "Party food and catering in NZ" }
};
async function categoryPage(cat, env) {
  const info = CAT_INFO[cat], pg = CAT_PAGES[cat];
  const { results } = await env.DB.prepare(`SELECT l.slug,l.name,l.category,l.area,l.city,l.cuisine,l.description,${PAID} AS featured FROM listings l LEFT JOIN featured f ON f.slug=l.slug WHERE l.status='approved' AND l.category=? ORDER BY l.name COLLATE NOCASE`).bind(cat).all();
  const shown = results.slice(0, 80), url = `${SITE}/${cat}`;
  const card = (x) => `<article class="card c-${esc(x.category)}${x.featured ? " feat" : ""}"><h3><a href="/listing/${esc(x.slug)}" data-track="card" data-slug="${esc(x.slug)}">${esc(x.name)}</a></h3>${x.featured ? '<span class="tag star">Early supporter</span>' : ""}${x.cuisine ? `<span class="tag">${esc(x.cuisine)}</span>` : ""}<span class="tag" style="background:#fff;color:var(--ink)">${esc(x.area === "All of NZ" ? "All of NZ" : (x.city ? x.city + ", " : "") + x.area)}</span><p>${esc(x.description)}</p></article>`;
  const regs = REGIONS.map((r) => ({ r, n: results.filter((x) => x.area === r.name).length })).filter((x) => x.n).map((x) => `<a href="/regions/${x.r.slug}/${cat}">${esc(x.r.name)} (${x.n})</a>`).join(" · ");
  const others = Object.keys(CAT_INFO).filter((c) => c !== cat).map((c) => `<a href="/${c}">${esc(CATS[c])}</a>`).join(" · ");
  const ld = (results.length ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "ItemList", name: pg.h1, itemListElement: shown.map((x, i) => ({ "@type": "ListItem", position: i + 1, name: x.name, url: `${SITE}/listing/${x.slug}` })) }).replace(/</g, "\\u003c")}</script>` : "") + crumbLd([["Home", SITE + "/"], [pg.h1, url]]);
  const body = `<main class="wrap prose wide"><p class="crumbs"><a href="/">All listings</a></p><h1>${esc(pg.h1)}</h1><p class="lead">${results.length ? `We list ${results.length} ${results.length === 1 ? "business" : "businesses"} in this category across New Zealand. ` : ""}${esc(info.intro)}</p>
${results.length ? `<div class="grid">${shown.map(card).join("")}</div>` : `<div class="empty"><h3>No listings yet</h3><p>Run a business like this? <a href="/submit">Add your free listing</a>.</p></div>`}
${regs ? `<h2>Browse by region</h2><p class="others">${regs}</p>` : ""}
<h2>Questions to ask before you book</h2><ul>${info.ask.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>
<div class="ad-slot" data-slot="listing"></div>
<h2>Helpful guides</h2><ul>${info.guides.map(([h, n]) => `<li><a href="${h}">${esc(n)}</a></li>`).join("")}<li><a href="/guides/birthday-party-planning-checklist-nz">Birthday party planning checklist</a></li></ul>
<h2>Other categories</h2><p class="others">${others} · <a href="/regions/">Browse by region</a></p>
<p class="note">Details change, so check with each business before you book. See our <a href="/disclaimer">disclaimer</a>. Run a business like these? <a href="/submit">Add your free listing</a>.</p></main><script src="/ads.js" defer></script><script src="/track.js?v=55184361" defer></script><script src="/shortlist.js?v=b9623313" defer></script>`;
  const desc = `${results.length ? `${results.length} listed. ` : ""}Find ${CATS[cat].toLowerCase()} for birthdays across New Zealand, with questions to ask before you book.`.slice(0, 160);
  return html(`${pg.title} | HappyBirthday.co.nz`, desc, body, `<link rel="canonical" href="${url}">` + ld);
}

// Every normal page on the site. Add new static pages here: they then appear in both sitemap.xml and the HTML site map at /sitemap.
// Fields: [url, label, group, listInXml]
const STATIC_PAGES = [
  ["/", "Home: search the directory", "Main pages", true], ["/submit", "Add your business", "Main pages", true], ["/about", "About us", "Main pages", true],
  ["/contact", "Contact us", "Main pages", true], ["/for-businesses", "Early supporter listing for businesses", "Main pages", true],
  ["/badge", "Free listing badge for businesses", "Main pages", false], ["/privacy", "Privacy", "Main pages", true], ["/disclaimer", "Disclaimer", "Main pages", true],
  ["/planner", "Birthday party planner and checklist", "Free party tools", true], ["/games", "Birthday party games and how to play", "Free party tools", true],
  ["/songs", "Happy Birthday song: play and sing along", "Free party tools", true], ["/calendar", "NZ school terms and public holidays", "Free party tools", true],
  ["/shortlist", "My shortlist", "Free party tools", false], ["/resources", "Resources for schools and parent groups", "Free party tools", true],
];

async function siteMapPage(env) {
  const li = (h, t) => `<li><a href="${h}">${t}</a></li>`;
  const groups = [...new Set(STATIC_PAGES.map((x) => x[2]))].map((g) => `<h2>${esc(g)}</h2><ul>${STATIC_PAGES.filter((x) => x[2] === g).map((x) => li(x[0], esc(x[1]))).join("")}</ul>`).join("");
  const cats = `<h2>Directory categories</h2><ul>${Object.keys(CAT_INFO).map((c) => li("/" + c, esc(CATS[c]) + " across New Zealand")).join("")}</ul>`;
  // Guides are read from the /guides/ index page, so every guide listed there appears here automatically.
  let guides = "";
  try {
    const r = await env.ASSETS.fetch(new Request(SITE + "/guides/"));
    if (r.ok) {
      const t = await r.text(), secs = [...t.matchAll(/<section class="gsec" data-c="([^"]+)">([\s\S]*?)<\/section>/g)];
      const link = /<a href="(\/guides\/[a-z0-9-]+)"><b>([\s\S]*?)<\/b><\/a>/g;
      const body = secs.length
        ? secs.map((m) => `<h3>${m[1]}</h3><ul>${[...m[2].matchAll(link)].map((x) => li(x[1], x[2])).join("")}</ul>`).join("")
        : `<ul>${[...t.matchAll(link)].map((x) => li(x[1], x[2])).join("")}</ul>`;
      guides = `<h2>Party planning guides</h2><p><a href="/guides/">All guides, with search</a></p>${body}`;
    }
  } catch (e) {}
  const ls = (await env.DB.prepare("SELECT slug,name,category,area FROM listings WHERE status='approved' AND slug IS NOT NULL ORDER BY name COLLATE NOCASE").all()).results;
  const combos = (await env.DB.prepare("SELECT area, category, COUNT(*) AS n FROM listings WHERE status='approved' GROUP BY area, category").all()).results;
  const regions = `<h2>Browse by region</h2><p><a href="/regions/">All regions</a></p><ul>${REGIONS.map((r) => {
    const subs = combos.filter((c) => c.area === r.name && c.n >= MIN_INDEXABLE && CAT_INFO[c.category]).map((c) => `<a href="/regions/${r.slug}/${c.category}">${esc(CATS[c.category])}</a>`);
    return `<li><a href="/regions/${r.slug}">${esc(r.name)}</a>${subs.length ? " (" + subs.join(", ") + ")" : ""}</li>`;
  }).join("")}</ul>`;
  const all = `<h2>All listings</h2>` + Object.keys(CAT_INFO).map((c) => { const rows = ls.filter((x) => x.category === c); return rows.length ? `<h3>${esc(CATS[c])}</h3><ul>${rows.map((x) => li("/listing/" + esc(x.slug), esc(x.name) + (x.area ? " (" + esc(x.area) + ")" : ""))).join("")}</ul>` : ""; }).join("");
  const body = `<main class="wrap prose wide"><p class="crumbs"><a href="/">Home</a></p><h1>Site map</h1><p class="lead">Every page on HappyBirthday.co.nz in one place. Looking for something? Start here, or <a href="/">search the directory</a>.</p>${groups}${cats}${guides}${regions}${all}</main><script src="/track.js?v=55184361" defer></script>`;
  const res = html("Site map | HappyBirthday.co.nz", "Every page on HappyBirthday.co.nz: free party tools, guides, directory categories, regions and listings, all in one place.", body, `<link rel="canonical" href="${SITE}/sitemap">`);
  res.headers.set("Cache-Control", "public, max-age=600");
  return res;
}

async function sitemap(env) {
  const { results } = await env.DB.prepare("SELECT slug FROM listings WHERE status='approved' AND slug IS NOT NULL").all();
  // Guides are discovered automatically from the /guides/ index page, so new guides listed there join the sitemap by default.
  let guides = [];
  try {
    const r = await env.ASSETS.fetch(new Request(SITE + "/guides/"));
    if (r.ok) guides = [...new Set([...(await r.text()).matchAll(/href="(\/guides\/[a-z0-9-]+)"/g)].map((m) => m[1]))];
  } catch (e) {}
  const combos = (await env.DB.prepare("SELECT area, category, COUNT(*) AS n FROM listings WHERE status='approved' GROUP BY area, category").all()).results;
  const comboUrls = combos.filter((c) => c.n >= MIN_INDEXABLE).map((c) => { const r = REGIONS.find((x) => x.name === c.area); return r && CAT_INFO[c.category] ? `/regions/${r.slug}/${c.category}` : null; }).filter(Boolean);
  const urls = [...STATIC_PAGES.filter((x) => x[3]).map((x) => x[0]), "/sitemap", "/guides/", ...Object.keys(CAT_INFO).map((c) => "/" + c), ...guides, "/regions/", ...REGIONS.map((r) => "/regions/" + r.slug), ...comboUrls, ...results.map((r) => "/listing/" + r.slug)];
  const xml = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + [...new Set(urls)].map((u) => `<url><loc>${SITE}${u}</loc></url>`).join("") + "</urlset>";
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}


/* ---------- weekly "new pages" email ---------- */
// The weekly content run adds public/reports/latest.json. Once the pages in it are live, this emails the list to NOTIFY_EMAIL (once per report).
async function sendContentReport(env) {
  if (!env.EMAIL || !env.NOTIFY_EMAIL) return;
  await init(env);
  const res = await env.ASSETS.fetch(new Request(SITE + "/reports/latest.json"));
  if (!res.ok) return;
  let rep;
  try { rep = await res.json(); } catch { return; }
  if (!rep || !rep.id || !Array.isArray(rep.pages) || !rep.pages.length) return;
  const done = await env.DB.prepare("SELECT v FROM meta WHERE k='last_report'").first();
  if (done && done.v === String(rep.id)) return;
  for (const pg of rep.pages) { // only email once every page really is live
    const r = await app.fetch(new Request(SITE + new URL(pg.url, SITE).pathname.replace(/\.html$/, ""), { headers: { "User-Agent": "HBNZ-bot liveness check" } }), env, { waitUntil() {} });
    if (r.status < 200 || r.status >= 400) { console.log("Report waiting, page not live yet:", pg.url); return; }
  }
  const one = (s) => String(s ?? "").replace(/[\r\n]+/g, " ");
  const lines = rep.pages.map((pg, i) => `${i + 1}. ${one(pg.title)}${pg.category ? " (" + one(pg.category) + ")" : ""}\n   ${SITE}${new URL(pg.url, SITE).pathname.replace(/\.html$/, "")}`);
  const text = [`${rep.pages.length} new pages are now live on happybirthday.co.nz${rep.date ? " (" + one(rep.date) + ")" : ""}.`, "", ...lines, "", rep.notes ? "Notes: " + one(rep.notes) : "", "", "To remove or change a page, tell Claude which one."].join("\n");
  await env.EMAIL.send({ from: "notifications@happybirthday.co.nz", to: env.NOTIFY_EMAIL, subject: `Happy Birthday NZ: ${rep.pages.length} new pages published`, text });
  await env.DB.prepare("INSERT OR REPLACE INTO meta (k,v) VALUES ('last_report',?)").bind(String(rep.id)).run();
}

/* ---------- router ---------- */
const app = {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendContentReport(env).catch((e) => console.error("Content report failed", e)));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname, m = request.method;
    if (url.hostname === "www.happybirthday.co.nz") return Response.redirect(SITE + p + url.search, 301);
    try {
      await init(env);
      if (p === "/api/listings" && m === "GET") return listings(env);
      if (p === "/api/popular" && m === "GET") return popular(env);
      if (p === "/api/track" && m === "POST") return track(request, env);
      if (p === "/api/admin/code" && m === "POST") return adminLogin(request, env, "code");
      if (p === "/api/admin/verify" && m === "POST") return adminLogin(request, env, "verify");
      if (p === "/api/admin/stats" && m === "GET") return admin(request, env, () => adminStats(url, env));
      if (p === "/api/submit" && m === "POST") return submit(request, env, ctx);
      if (p === "/api/contact" && m === "POST") return contact(request, env, ctx);
      if (p === "/api/admin/listings" && m === "GET") return admin(request, env, () => adminList(url, env));
      if (p === "/api/admin/counts" && m === "GET") return admin(request, env, () => adminCounts(env));
      if (p === "/api/admin/delete" && m === "POST") return admin(request, env, () => adminDelete(request, env));
      if (p === "/api/admin/extra" && m === "GET") return admin(request, env, () => adminExtraGet(url, env));
      if (p === "/api/admin/extra" && m === "POST") return admin(request, env, () => adminExtraSave(request, env));
      if (p === "/api/admin/photo" && m === "POST") return admin(request, env, () => adminPhotoAdd(request, env, url));
      if (p === "/api/admin/photo-delete" && m === "POST") return admin(request, env, () => adminPhotoDelete(request, env));
      if (p === "/api/admin/email-instructions" && m === "POST") return admin(request, env, () => adminSendInstructions(request, env));
      if (p.startsWith("/photo/") && m === "GET") return photo(p.slice(7), env);
      if (p === "/api/admin/emailed" && m === "POST") return admin(request, env, () => adminEmailed(request, env));
      if (p === "/api/admin/feature" && m === "POST") return admin(request, env, () => adminFeature(request, env));
      if (p === "/api/admin/status" && m === "POST") return admin(request, env, () => adminStatus(request, env));
      if (p.startsWith("/api/")) return json({ error: "Not found." }, 404);
      if (p.startsWith("/listing/") && m === "GET") return detail(decodeURIComponent(p.slice(9)), env, request, ctx);
      { const rc = p.match(/^\/regions\/([a-z0-9-]+)\/([a-z]+)\/?$/); if (rc && m === "GET") return regionCategoryPage(rc[1], rc[2], env); }
      { const cp = p.match(/^\/(cakes|venues|entertainers|supplies|food)\/?$/); if (cp && m === "GET") return categoryPage(cp[1], env); }
      if ((p === "/regions" || p === "/regions/") && m === "GET") return regionIndex();
      if (p.startsWith("/regions/") && m === "GET") return regionPage(decodeURIComponent(p.slice(9)).replace(/\/$/, ""), env);
      if (p === "/sitemap.xml") return sitemap(env);
      if (p === "/sitemap") return siteMapPage(env);
      {
        const ar = await env.ASSETS.fetch(request);
        if (ar.status === 404 && (m === "GET" || m === "HEAD") && !p.startsWith("/api/") && !/\.(json|xml|txt|js|css|svg|png|jpe?g|webp|ico|woff2?|map)$/i.test(p)) {
          return html("Page not found | HappyBirthday.co.nz", "That page could not be found.", `<main class="wrap prose"><h1>Sorry, we can't find that page</h1><p class="lead">The link may be old or mistyped. Here are some good places to start.</p><ul><li><a href="/">Search the directory</a></li><li><a href="/guides/">Party guides</a></li><li><a href="/planner">Party planner</a></li><li><a href="/regions/">Find parties by region</a></li><li><a href="/sitemap">Site map</a></li></ul></main>`, '<meta name="robots" content="noindex">', 404);
        }
        return ar;
      }
    } catch (e) {
      if (p.startsWith("/api/")) return json({ error: "Something went wrong. Please try again." }, 500);
      return new Response("Something went wrong. Please try again.", { status: 500 });
    }
  }
};

export default app;
