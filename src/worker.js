const CATS = ["cakes", "venues", "entertainers", "supplies"];
const AREAS = ["All Auckland", "Auckland Central", "North Shore", "West Auckland", "South Auckland", "East Auckland"];
const CREATE = "CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, area TEXT, description TEXT, website TEXT, phone TEXT, address TEXT, email TEXT, status TEXT DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP)";
const INSERT = "INSERT INTO submissions (name,category,area,description,website,phone,address,email) VALUES (?,?,?,?,?,?,?,?)";

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

async function submit(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (d.company_url) return json({ ok: true }); // honeypot: silently drop bots
  const c = (v, m) => String(v ?? "").trim().slice(0, m);
  const r = { name: c(d.name, 100), category: c(d.category, 20), area: c(d.area, 30), description: c(d.description, 500), website: c(d.website, 200), phone: c(d.phone, 30), address: c(d.address, 150), email: c(d.email, 120) };
  if (!r.name || !r.description) return json({ error: "Business name and description are required." }, 400);
  if (!CATS.includes(r.category)) return json({ error: "Choose a category." }, 400);
  if (!AREAS.includes(r.area)) return json({ error: "Choose an area." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) return json({ error: "Enter a valid email address." }, 400);
  if (r.website && !/^https?:\/\//.test(r.website)) return json({ error: "Website must start with http:// or https://" }, 400);
  const run = () => env.DB.prepare(INSERT).bind(r.name, r.category, r.area, r.description, r.website, r.phone, r.address, r.email).run();
  try {
    await run();
  } catch (e) {
    if (!String(e).includes("no such table")) return json({ error: "Could not save your listing. Please try again later." }, 500);
    await env.DB.exec(CREATE); // first submission: create the table, then retry
    await run();
  }
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/submit" && request.method === "POST") return submit(request, env);
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  }
};
