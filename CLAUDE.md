# Happy Birthday NZ: instructions for Claude

Site: https://happybirthday.co.nz (Cloudflare Worker + static assets + D1). GitHub pushes to `main` deploy automatically.
Owner: non-technical, NZ-based. Never ask them to run commands. Never print or request passwords or secrets.

## Weekly content run (scheduled)

Goal: publish 5 genuinely useful new guide pages per week (up to 10 only if every page meets the quality bar), based on what New Zealand parents are searching for and what is coming up in the next 4 to 8 weeks.

### Steps
1. `git pull`. Read `content/guides/*.json` (titles and slugs) so you never repeat a topic.
2. Choose topics for SEO, not just interest. Read `content/topic-backlog.md` for the priority list and the weekly mix, then research:
   - Use WebSearch (real current date) to test each candidate query. Note related searches and "people also ask" style questions, and look at who ranks. Prefer queries where the results are thin, overseas (US or UK), or generic, and where an NZ-specific page would be genuinely better. Avoid head terms dominated by big brands.
   - Favour long-tail, high-intent queries with a New Zealand angle (NZ dates, NZ places, NZ school terms, NZ culture such as 21st birthdays, NZ spelling).
   - Time seasonal pieces 6 to 8 weeks before the peak (school holidays, long weekends, Matariki, Christmas, Easter, Halloween, start of school year).
   - One main query per page, and never two pages chasing the same query. Check existing titles first.
   - Weekly mix of 5: two evergreen high-volume guides (themes, ages, games, food), one seasonal or upcoming-date guide, one milestone or NZ-specific guide, one guide that naturally leads into the directory (venue, cake or entertainer types, how to choose and what to ask).
   Write down the main query for each page in the report notes.
3. Write each page as `content/guides/<slug>.json` with fields: `slug`, `title`, `description` (max 175 characters), `category` (one of Planning, Ideas, Themes, By age, Milestones, Games and activities, Cakes, Food, Venues, Seasonal, Towns and regions, Entertainment, Checklists), `published` (YYYY-MM-DD, today), `body` (HTML using only h2, h3, p, ul, ol, li, b, a). Do not include an h1 (the page adds it).
4. Run `python3 tools/build_guides.py`. It rejects thin or malformed pages. Fix every problem it lists.
5. Add the report (see below), commit, and push to `main`. Cloudflare deploys within minutes, and the site emails the owner the list of pages once they are live.

### On-page SEO rules for every guide
- Title: main query near the start, under 60 characters, readable, no clickbait. Description: one clear sentence under 175 characters that makes a parent want to click.
- Open with a direct answer or summary in the first two or three sentences, then go into detail.
- Use h2 headings that match the sub-questions parents actually ask. Include a "Frequently asked questions" h2 with 3 to 5 real questions as h3 and short, accurate answers.
- Add original value that competitors lack: NZ specifics, checklists, timelines, comparison tables written as lists, "what to ask" lists. Never rewrite another site's article.
- Link to the directory (`/`, a region page, or a relevant guide) where it helps the reader, using natural anchor text.
- Mention a character, film or game theme by name only to describe the party idea. No logos, images, or implied endorsement.

### Quality bar (do not publish a page that fails any of these)
- 600 to 1000 words, original, written for parents in New Zealand, plain NZ English, helpful before it is promotional.
- Every factual claim must be something you checked from a reliable source during this run (official or business websites, government or council pages). If you cannot verify a fact, leave it out. No invented prices, opening hours, statistics, quotes or reviews. Prefer "ask the business" to guessing.
- Name a specific business only if its own official page confirmed the detail. Do not copy text from any source. Write in your own words.
- Health, allergy, safety and legal topics: general information only, tell readers to follow a doctor's or official advice, and mention 111 for emergencies where relevant.
- Add at least two internal links, for example `<a href="/">Search the directory</a>`, `<a href="/regions/nelson">Nelson</a>` or `<a href="/guides/another-guide">another guide</a>`. Only link to guides that exist.
- Do not use AI-sounding filler, keyword stuffing or near-duplicate pages (no "best X in <town>" pages that only swap the town name unless each has genuinely different local content).
- If fewer than 5 topics clear the bar, publish fewer and say why in the report notes. Quality matters more than the number.
- Do not change listings, secrets, admin code, ads or analytics. Only touch `content/guides/`, `public/guides/`, the guide block of `public/index.html` (via the build script), and `public/reports/`.

### Report (this triggers the owner's email)
Write `public/reports/latest.json` and a copy at `public/reports/<id>.json`:
```json
{"id": "2027-W02", "date": "11 January 2027", "pages": [{"title": "...", "url": "/guides/<slug>", "category": "Seasonal"}], "notes": "Topics chosen because ... Anything skipped or uncertain."}
```
`id` must be new each week (ISO week). Include only pages that are actually pushed. The site's hourly job emails the owner once every listed page returns a live response, so push the report in the same commit as the pages.

### Site map (HTML) and internal linking
- The HTML site map at `/sitemap` is built by the Worker. New guides appear in it automatically (it reads `/guides/`), so no extra step is needed for guide pages.
- If you ever add any other new top-level page to `public/`, add it to `STATIC_PAGES` in `src/worker.js`. `python3 tools/build_guides.py` fails and tells you if a page is missing.
- Every new guide should also link to at least two other pages on the site (tools, directory, categories or other guides), and where natural to `/songs`, `/planner` or `/games`.

### Stylesheet version
- After any change to `public/style.css`, run `python3 tools/build_guides.py`. It adds a version to every `/style.css?v=...` link so visitors never see a page with an old cached stylesheet.

### If something goes wrong
Do not force-push. If the push fails, pull and retry once. If it still fails, stop and explain the problem in your final message so the owner sees it.
