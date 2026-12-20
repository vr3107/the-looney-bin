# The Looney Bin

A static job-search and application-tracking workspace. The interface is split into HTML, CSS, and ordered JavaScript files so the app is easier to maintain.

## Run locally

No build step is required. From this directory, run:

```sh
python3 -m http.server 8080
```

Then open [http://localhost:8080](http://localhost:8080).

## AI v2 (agents)

All AI goes through a shared runtime in `functions/_lib/ai/` (provider fallback, model tiers, a usage row per call). **Deep match analysis** in job details runs three agents: Job Intelligence and Resume Intelligence read the posting and resume (every claim must quote its source, or it's dropped), then Matching Intelligence uses embeddings to find requirements your resume covers in other words. The match % is still the deterministic score. From the same panel, **Tailor my resume for this job** opens the Tailor resume screen, which rewrites every bullet (the API and MCP can also request a server-side tailoring proposal to approve). Easy Apply forms offer **Draft answers from my resume** (personal and legal questions are always left to you), and My profile has **What should I learn next?**, built from skill gaps counted across your saved jobs. On for everyone; switch it in **Admin › People and invites › AI (v2)** (or the `AI_V2` variable), where usage by feature and model is shown too. Claude and Muse can run the analysis with the MCP tool `analyze_match`. A Python lab in `lab/` tunes the matching from your ✓/✗ labels. Details: [docs/AI_ARCHITECTURE.md](docs/AI_ARCHITECTURE.md).

## Help assistant and feedback

A round **?** button (bottom right, for job seekers and recruiters) opens **Help**:

- **Ask**: questions about using The Looney Bin, answered by Workers AI from the help guide in `functions/_lib/help-guide.js` (retrieval-augmented: only the guide sections that match the question go to the model, and only the ones for the person's account type). It can't see resumes, jobs or account data, never asks for secrets, and conversations aren't stored. Limits: 40 questions an hour, 200 a day. Without AI it answers with the closest guide section. When a message is a bug report, idea or praise, it offers **Send as feedback**.
- **Feedback**: bug, idea, question or praise, an optional 1–5 rating, and a message. People see their own feedback, its status and any reply. The admin team (owners and admins) gets an email for each one (not for their own) and manages them in **Admin › People and invites › Feedback from users** (status new / seen / planned / done, plus a reply). Deleting an account deletes its feedback.

## Crash reports and outage alerts

The admin team (every owner and admin) is told when something breaks:

- **Server crashes**: any API error is recorded and emailed (`functions/_lib/errors.js`).
- **Browser crashes**: uncaught errors in the site's own code are sent from `js/crash-report.js` to `/api/crash`. Browser-extension errors, other sites' scripts and being offline are ignored.
- **Site down**: every scheduled job-alerts run (about every 15 minutes) first checks `/signin` and `/api/health` (API plus database). If both tries 30 seconds apart fail, it emails the admin team straight from GitHub Actions, reminds every 3 hours, and emails again when the site is back. Addresses come from the last run that reached the site, plus the optional `ALERT_EMAILS` repository secret.

Errors are grouped, so one bug is one row with a count. Each error emails when first seen, then at most every 6 hours while it continues, with at most 12 crash emails a day in all. Emails, tokens, long numbers and query strings are removed before anything is stored. Everything is listed in **Admin › People and invites › Site health**, where each can be marked resolved.

Keep `help-guide.js` up to date when features change; it is everything the assistant knows.

## Forgot password

Job seekers and recruiters can reset a forgotten password from **Forgot password?** on the sign-in page (or `/reset`). They get an email with a link and a 6-digit code; either works once and expires in 60 minutes. A new request cancels the old one, and five wrong codes use it up. The page answers the same whether or not the email has an account, and requests are rate-limited per email and per network. The link's token travels in the `#fragment` and is removed from the address bar, so it never reaches server logs. A reset signs out every device, disconnects connected apps, and emails a "your password was changed" notice. Emails go out with the next site-email run (a minute or two when `GITHUB_DISPATCH_TOKEN` is set, otherwise up to about 10 minutes).

## Applied before

Every application stays with its job in the tracker: when you applied, and the exact resume you sent. If you look at, or start applying to, a job at a company you've already applied to, The Looney Bin says so: which job, when, and with which resume. This shows on search cards ("✓ Applied" or "Applied to Acme before"), in job details, in the Easy Apply form, and in a check before a card's Apply link opens. Company names are matched loosely ("Acme, Inc." = "ACME Technologies"). Claude and Muse get the same information through the MCP tools.

## Learning from you

The Looney Bin learns what each person wants from what they already do: saving, applying, interviews and offers mean "more like this", and hiding a job means "not for me". After 5 of each, a small model (logistic regression) trains in the browser on that person's own activity. **Sort › Picked for you** ranks jobs by it, a ★ badge says why, and **My profile › How your search is learning** shows what it learned and how well it predicts jobs it didn't train on. [docs/LEARNING.md](docs/LEARNING.md) explains each step as a lesson in ML and Gen AI.

## Connect Claude or Meta Muse (MCP)

The Looney Bin has an MCP server at `https://the-looney-bin.pages.dev/mcp`. AI apps that support remote MCP servers can connect to it: search jobs, explain match scores, update the tracker, and draft tailored resumes that you review in the app. Add it as a custom connector in Claude; in Meta Muse, ask it to build a custom connector to that address. Then sign in and press **Allow**. You choose read-only access or read and changes. Remove a connection any time under Account settings › Connected apps. See [docs/MCP.md](docs/MCP.md) for the tools, rules and security.

## Easy Apply

Recruiters have their own account type, sign-in (`/recruiters/signin`) and workspace (`/recruiter`). Companies that use Greenhouse or Lever connect their hiring system there with an apply-only key. After the site owner approves a connection, the company's open jobs show an **⚡ Easy Apply** button. Job seekers review a prefilled form, choose a resume (tailored versions first), and press Submit. The application lands in the company's hiring system and the job moves to Applied in the tracker. Keys are stored encrypted with the `EMPLOYER_KEY_SECRET` Cloudflare secret, which must be set to turn Easy Apply on. See [docs/EASY_APPLY.md](docs/EASY_APPLY.md).

## Job alerts

Under **Job alerts**, pick a resume, the job titles to watch, a location and a match level (60–95%). New postings are checked about every 15 minutes, even when the site is closed, from the same sources and with the same match scoring as **Find roles**. Every new job at or above your level is sent to you individually, as a phone/browser notification and an email, with the job title, company, match % and a link to the posting. Matches are sent as soon as they're found between 6 AM and 6 PM in your time zone; anything found overnight comes together in one email (and one round of notifications) at 6 AM, and at 6 PM a recap email lists every job sent that day. Only newly posted jobs are sent (posted in the last 2 days), each once; the first check of a new alert only sends jobs posted in the last day.

**Turn on phone notifications**

- **iPhone (iOS 16.4+):** open the site in Safari → Share → *Add to Home Screen*. Open *Looney Bin* from the home screen, sign in, go to **Job alerts** → *Turn on notifications*.
- **Android / desktop:** open **Job alerts** → *Turn on notifications* and allow them.

**Turn on email** (one-time, site owner; free, no domain needed): alerts are emailed to each user's own account address (Gmail, Outlook, Yahoo, school or work email all work). They are *sent from* a Gmail account:

1. Create a Gmail account for the site (e.g. `looneybin.alerts@gmail.com`), or use your own. With your own, `GMAIL_USER` can be a +address such as `you+looneybin.alerts@gmail.com`: emails show that as the sender, Gmail signs in with `you@gmail.com`, and the app password comes from that account.
2. Turn on 2-Step Verification for it (Google Account → Security).
3. Create an app password: Google Account → Security → *App passwords* (search "App passwords"), name it "Looney Bin". Copy the 16-letter password.
4. GitHub → this repository → Settings → Secrets and variables → Actions → *New repository secret*: add `GMAIL_USER` (the Gmail address) and `GMAIL_APP_PASSWORD` (the app password).

Gmail allows about 500 emails a day. Alternative for a verified domain: `RESEND_API_KEY` and `RESEND_FROM` ([Resend](https://resend.com)); Gmail is used when both are set.

**How it runs:** `.github/workflows/job-alerts.yml` runs `scripts/job-alerts.mjs` on GitHub Actions. It proves who it is with GitHub's signed OIDC token (checked by `functions/_lib/alerts.js`: this repository, `main`, this workflow), so no site secret is stored anywhere. The notification keys are created by the site on first use and kept in the database. Jobs already checked are remembered in the workflow's cache; only jobs actually sent are stored in the database. GitHub pauses scheduled workflows after 60 days without repository activity; re-enable it under Actions → Job alerts if that happens. To test without sending anything: Actions → Job alerts → *Run workflow* with **dry run** ticked.

## Project layout

Flowcharts of how the app works and how every file connects: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

- `index.html` — page structure and ordered script loading
- `styles.css` — application styles
- `js/` — app behavior, job search, resume library, matching, tailoring, DOCX export, and application history
- `data/` — reference data the app loads when needed: the company directory, and U.S. places and ZIP codes for location search
- `fonts/` — Noto Sans and Noto Serif (SIL Open Font License, `fonts/OFL.txt`), used only for PDF downloads of resumes with letters the standard PDF fonts can't show (ő, ł, Ş, Greek, Cyrillic). Resumes in scripts these fonts don't cover (Chinese, Japanese, Arabic, …) are offered as .docx instead of a PDF with missing characters.
- `scripts/` — builders for the daily job index, the places data and the Y Combinator company list
- `docs/` — architecture flowcharts
- `functions/` — Cloudflare Pages Functions (accounts, Dice search, job boards that need a server, AI tailoring)

The app keeps its existing browser storage identifiers so saved resumes and applications in the current browser remain available after the source is split. Resume and application records are stored in that browser; they are not committed to this repository.

## Downloading the tailored resume

**Download .docx** always builds the tailored resume on your original Word file, so it keeps the same layout: centered name and contact line, bold labels (e.g. Core Competencies), bullets, spacing, fonts, and job titles with dates on the right. Only the changed text is replaced.

- If the resume was uploaded as a .docx, that file is used automatically. A resume added as text (e.g. “Primary resume”) uses an uploaded .docx with the same name line at the top.
- If no original .docx is found, the app asks you to choose it once and remembers it for that resume. You can instead download a standard layout that follows the usual resume pattern (centered header, bold headings and labels, bullets, right-aligned dates).
- **Download .pdf** builds a fresh PDF from the tailored text in the usual resume layout (centered name and contact line, ruled headings, bold labels, job titles with location and dates on the right, wrapped bullets), using the original PDF's margins, font family, and size when the resume came from a PDF. Nothing is drawn over the old PDF, so there is no hidden old text for an ATS to read, and nothing runs past the margins.
- A PDF is read as visual lines, so wrapped lines are joined back into whole bullets and paragraphs before tailoring; the AI rewrites complete bullets.
- AI rewrites of experience and project bullets must still describe the same work as your original bullet; a rewrite that swaps in different work is held for your review instead of being applied.

## Tailoring for a different field

When the job is in a different field from your resume (for example a data center resume for a Data Engineer or SAP job: the job's title isn't in your resume and most of its skills aren't), the AI re-targets the whole resume instead of polishing it for your old field:

- **Skills**: categories are renamed and regrouped for the new job, skills the job has no use for (e.g. cabling, subnetting, Cisco IOS for a data engineering job) are removed, and skills you select under “Skills this job wants” get their own correctly named category at the top (e.g. “Programming: Python, SQL”).
- **Summary**: positions you for the target role with your transferable strengths, without claiming years in the new field.
- **Bullets**: each is reframed around the part of your real work the job values (automation, documentation and record accuracy, troubleshooting, SLAs, change management, stakeholders); bullets with nothing transferable can be dropped, but every role keeps at least two. Job titles, employers, and dates never change, and no work is invented.
- Bullets keep their tense: present for your current role, past for earlier ones.

## AI providers

AI tailoring and cover letters (`functions/api/tailor.js`) try these in order. A provider without a key is skipped, and the next one is used if a provider fails or is out of quota:

| Order | Provider | Set in Cloudflare Pages → Settings → Variables and Secrets |
| --- | --- | --- |
| 1 | Groq (free tier) | Secret `GROQ_API_KEY`; optional `GROQ_MODEL` (default: Qwen 3.8 27B, then GPT-OSS 120B) |
| 2 | Cloudflare Workers AI | The `AI` binding in `wrangler.toml` (free: 10,000 neurons a day, reset at 00:00 UTC) |

Add keys as **Secret** (encrypted) for both Production and Preview. Secrets only apply to new deployments: after adding or changing one, redeploy (Deployments → latest → Retry deployment, or push a commit). To check which provider is answering, look at the `model` field of an `/api/tailor` response (`groq:…` or `cloudflare:…`). Never put keys in this repository or in the browser code. When every provider is out of quota, the page says so.

## Where jobs come from

**Find jobs** searches all of these together and ranks every posting against your resume:

| Source | How | Setup |
| --- | --- | --- |
| **Company career sites** | Each company's own job board, through the public APIs of the hiring systems they use: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee. Read directly by your browser. | None. About 125 companies checked to have U.S. jobs are included (Stripe, Airbnb, Databricks, OpenAI, SpaceX, Anduril, Jane Street, Plaid, …). Each search also checks live up to 150 more companies that the job index shows hiring for the searched roles (Greenhouse, Lever and Ashby), which adds same-day postings and full descriptions. |
| **Y Combinator startups** | About 400 YC companies hiring in the U.S. or remotely, read live from their own Greenhouse, Lever or Ashby job boards. Each posting is tagged with the YC batch (e.g. `YC W21`) and links to the company's YC page. The company list (`data/yc-boards.json`) comes from [yc-oss/api](https://github.com/yc-oss/api), an open daily copy of YC's public company directory; refresh it with `node scripts/build-yc-boards.mjs`. ycombinator.com and Work at a Startup are not read (their terms don't allow automated collection), so roles posted only there aren't included. | None |
| **Job index** (about 1.2 million US jobs from company career sites on Greenhouse, Lever, Ashby, Workday, iCIMS, BambooHR and Paylocity) | A daily index built by `.github/workflows/jobs-index.yml` from the public dataset of [Riley-Dorrington/job-board-aggregator](https://github.com/Riley-Dorrington/job-board-aggregator) (MIT licensed) and published to the Cloudflare Pages project `looney-bin-jobs`. A search downloads only the file for the least common word in each role (usually under 1 MB). Each job links to its official posting. | GitHub repository secrets `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID` for the daily workflow |
| **Workday career sites** | Live keyword search of employers' Workday sites through `/api/workday` (signed-in only; contacts only `*.myworkdayjobs.com`). 40 large employers every search (Capital One, Cisco, NVIDIA, Salesforce, Cleveland Clinic, KeyBank, …) plus up to 80 more that the job index shows hiring for the searched roles; 20 newest matches per employer, cached 1 hour. Listed under Company sites. | None |
| Dice | Dice's job search service (`/api/dice-search`) | None |
| Jobicy, Arbeitnow, Remote OK, Remotive | Public remote-job feeds, read by the browser | None |
| Himalayas | Public remote-job API, through `/api/boards` | None |
| Working Nomads | Public remote-job feed, through `/api/boards` (left out of place searches) | None |
| Adzuna | Large U.S. job aggregator, through `/api/boards`; place searches send the town and distance | Free developer keys at developer.adzuna.com → Cloudflare secrets `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` |
| Jooble | Job aggregator, through `/api/boards` | Free key at jooble.org/api/about → Cloudflare secret `JOOBLE_API_KEY` |
| **Google Jobs** (includes postings from LinkedIn, Indeed, Dice, ZipRecruiter, Glassdoor) | Google's job listings through SerpApi, `/api/boards`; two pages (20 postings) per job search, each a SerpApi search, cached 6 hours. Each card links to every board the posting is on, and the LinkedIn / Indeed / Dice board filters show them. | Free plan (250 searches/month, no card) at serpapi.com → Cloudflare secret `SERPAPI_API_KEY` |
| LinkedIn, Indeed, ZipRecruiter, Google Jobs | No public jobs API (LinkedIn's is partner-only, and scraping breaks their terms); links open the same search on their sites with your filters applied (posting age, remote/hybrid/on-site, job type, level, newest first) | — |

Also searched automatically: **Hacker News "Who is hiring?"** (this month's thread of direct-from-company posts, via HN's public Algolia search; no key) and **USAJOBS** (US federal jobs; free key at developer.usajobs.gov → Cloudflare Secrets `USAJOBS_API_KEY` and `USAJOBS_EMAIL`, the email you registered with).

**Add a job from a link:** in **Add a job**, paste the posting's link and the title, company, location, salary, job ID, posting date, job type and full description fill in (`/api/job-from-link`, signed-in only). Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Recruitee and Dice postings are read from those systems' public posting data; other career pages from the standard job data most sites publish (schema.org JobPosting), else the page title and summary. LinkedIn, Indeed, Glassdoor and ZipRecruiter don't allow other sites to read their pages: the link and job ID are kept and the Save to Looney Bin button brings in the rest. Only public web addresses are fetched, and every redirect is checked.

**Related titles (on by default):** each search also asks the job index, Workday sites and Dice about related titles (e.g. Data Engineer → Analytics Engineer, Data Architect, ETL Developer). Related results are labelled and ranked after direct matches. Turn **Related titles** off in the results bar to see only titles matching what you typed; the choice is saved. Put a title in "quotes" to skip related titles for it.

**Duplicates:** the same posting found on several boards (e.g. Google Jobs and Dice, or the job index and the company's own board) shows as one card with a link to each board. Postings are matched by the hiring system's posting ID, the link, or the same title, company and town.

**Paste search results:** on Dice, LinkedIn, Indeed or any job site's search results, press Ctrl/⌘+A then Ctrl/⌘+C and paste into the box under **Save jobs from Dice, LinkedIn & Indeed**. Every job on the page comes in with its official link, company, location, salary and posting date; you confirm before they're saved.

**Save to Looney Bin button:** on Find jobs, open **Save jobs from Dice, LinkedIn & Indeed** and drag the green button to your bookmarks bar. While browsing Dice, LinkedIn, Indeed, ZipRecruiter or Glassdoor (signed in, any filters), click it: on a search-results page it saves every job listed, on a posting it saves that job with its full description. The Looney Bin opens, shows the jobs, and saves the ones you keep. It only reads the page you're viewing, only when you click it.

**Company autocomplete:** start typing a company name in **Company career sites** and pick it from 15,000+ companies with public Greenhouse, Lever or Ashby job boards (`data/company-directory.json`, from [Riley-Dorrington/job-board-aggregator](https://github.com/Riley-Dorrington/job-board-aggregator), MIT licensed; see `data/company-directory.LICENSE`). If a company is listed on more than one system, the one with open jobs is used.

**Following more companies:** open **Company career sites** on the Find jobs page and paste a company's careers page link (e.g. `boards.greenhouse.io/figma`, `jobs.lever.co/…`, `jobs.ashbyhq.com/…`, or the company's own careers page — the app finds the hiring system it uses) or type the company name. Remove any company with ×. Companies on Workday or their own custom systems (e.g. Microsoft, Amazon) don't offer a public jobs feed.

For Greenhouse and SmartRecruiters, descriptions are fetched for the 200 best title matches; any other posting loads its description when you open it.

## Cloudflare Pages

This is a static site. In Cloudflare Pages, connect this GitHub repository, select no framework, leave the build command empty, and set the output directory to the repository root (`.`). Each push to the connected branch can then publish the site.

No API credentials belong in these frontend files. For future AI features, put provider credentials in a server-side Cloudflare Worker secret and call that Worker from the app.

## ATS match score

Every match % in the app (search cards, tracker, job details, tailoring) is an ATS-style score computed in `js/ats-score.js`:

| Part | Weight | What it checks |
| --- | --- | --- |
| Required skills | 45 | Skills and tools named in the job (must-haves count double, nice-to-haves less). Full credit when shown in Experience or Projects; 80% if only in the summary, 60% if only in the skills list, 50% elsewhere |
| Job keywords | 15 | The job's most repeated terms (verb forms match: built/build); needs at least 3 to be scored |
| Job title | 15 | Full credit when the core title is a title you've held or your headline; less when it's only mentioned in passing |
| Years of experience | 15 | Years from the dates in your Experience section (school dates excluded) or a stated "N+ years of experience". If the posting gives no number, a Senior/Lead/Staff title implies one. Below an explicit requirement, credit falls faster than the gap; unrelated years count less |
| Education | 5 | Degree level vs. the job's requirement ("or equivalent experience" honored) |
| ATS-friendly format | 5 | Email, Experience/Skills/Education sections, bullets, length |

Strict rules on top: each must-have skill with no evidence anywhere costs 4 more points (up to 16). Parts the posting doesn't ask about (no years, no degree) give their points to skills rather than counting as 100%. Synonyms count (Postgres = PostgreSQL, k8s = Kubernetes, GenAI = generative AI, sklearn = scikit-learn), and words that are also plain English (Go, R, Excel, React, Swift) only count when written as the skill. The job details window shows each part's points, which skills earned full or partial credit, and the must-have penalty.

## Tailoring a resume

Open a saved job and choose **Update resume for this job**. The tailoring page shows:

- **Before / After** ATS scores side by side, with a bar for each part of the score that updates as you edit.
- **Skills this job wants**: green skills are already in your resume; tap a yellow skill only if you genuinely have it, and it will be added to the matching Skills line (e.g. Kubernetes → “Cloud & tools”).
- **Tailor**: with AI enabled, the resume is rewritten for the job (summary, experience and project bullets, skills) using the job's exact title and keywords where your experience supports them; then ATS fixes add the job's title as a headline when needed and add your confirmed skills. The AI reads the job description and the role (the job title plus any target role on the job or resume) and rewrites the summary and every experience and project bullet in the job's own wording, not just the skills. Verified changes are applied automatically and listed under **Changes**, where any one can be undone. A rewrite is held for your review only if it claims a tool or required skill that isn't in your resume (and you haven't tapped it under “Skills this job wants”), or names something that appears in neither your resume nor the job. Without AI, **Apply quick ATS fixes** adds the title and confirmed skills only.
- **Target ATS score** (90%+ by default, or 95%+): the tailored resume always aims for 90–100%, and never lower than your original resume's score (a resume already at 93% stays at 93% or higher). With AI, tailoring runs up to 3 rounds (each can take up to about 2 minutes with the live AI): after each round the page re-scores the draft and sends what's still missing (exact title, job keywords, confirmed skills) back to the AI, until the target is reached or no further progress is possible.
- Any single change that would lower the ATS score is left out (listed under **Changes**, where you can still apply it), so tailoring never ends below the original score.
- The final **tailored resume ATS score** is shown in the After card and the status line; once saved, that score is what the job shows in the tracker.
- **Missing skills pick-list**: under “Skills this job wants”, every job skill missing from your resume is listed (required ones are marked). Select the ones you have experience with, or **Add all** / **Clear**; the page shows the estimated ATS score with your selection and with all of them. Press **Update resume with selected skills** and they are added to your Skills section and worked into your summary and bullets. Skills you don’t select are never added.

Every AI edit is checked first: contact details, headings, job titles, company/date lines and education are never changed; edits that add numbers not in your resume are discarded; edits that mention a skill you haven't confirmed are flagged for review instead of applied; and for PDFs, rewrites too long for their line are flagged.

Downloads keep the original file's formatting. **.docx** edits your original Word file in place (only the changed characters are rewritten, so fonts, sizes, bold/italic, tabs and bullet numbering are preserved, and added bullets are cloned from the bullet above). **.pdf** keeps your original PDF pages and redraws only edited lines at the same position and size with the closest standard font. **Save for this job** stores the tailored version with the job.

## Cover letters

From a job's details (or the tailoring view), choose **Draft cover letter** / **Write cover letter**. Pick the resume version (original or a job-specific tailored version), tone, and length, optionally add a hiring manager and true details, then **Write with AI** (or **Quick draft** without AI). Facts in the letter that don't appear in your resume or notes are flagged for review. Save the letter to the job, copy it, or download it as DOCX (built inside your resume's Word document, so it uses the same fonts, size, and margins), PDF (matching your resume's font style and size), or TXT.

## AI setup

AI tailoring and cover letters call the Pages Function `functions/api/tailor.js`, which uses a Workers AI binding named `AI`. The binding is declared in `wrangler.toml`, so Cloudflare Pages attaches it automatically on every deploy from GitHub — no dashboard setup is needed. (Because `wrangler.toml` is present, Pages treats it as the source of truth for bindings and environment variables; add any future bindings there.) The function tries Qwen 3.8 27B first, then GPT-OSS 120B, then Llama 3.3 70B if a model is unavailable. Requests are sent only after you allow AI once in the app; nothing is stored on a server. Workers AI usage counts against Cloudflare's free daily allocation, then metered pricing.

## Job search sources

The browser ranks jobs from the configured public feeds and calls `functions/api/dice-search.js` for Dice listings. Dice's MCP search supports paged results; the app requests up to three pages per entered role and stores the returned direct posting URL on each result. Dice postings appear in the ranked results with an **Open Dice posting** button (or a **Dice posting** button when the same job also came from another feed). When Dice's service returns an error or no postings, a Dice card at the top of the results links to the same search on dice.com for each entered role, carrying the location, remote/hybrid, and posting-age filters. In a place search (see **Location search**) Dice is asked for the town and the distance in miles, for on-site and hybrid jobs. LinkedIn does not expose an open job-listing feed for this app, so the search page provides per-role links into LinkedIn's own job search instead of scraping its listings. Indeed, ZipRecruiter, and Google Jobs are also available as targeted external searches. Source links on imported result cards point to the specific posting where the feed supplies one.

## Resumes: file types and layouts

Upload resumes as Word (.docx, .docm, .dotx, or old .doc), PDF (text-based or scanned), OpenDocument (.odt), Rich Text (.rtf), plain text (.txt, .md), a web page (.html), Apple Pages (read from the preview copy Pages saves inside the file), or a photo or screenshot (.png, .jpg, .webp). Everything is read in the browser; the file isn't sent anywhere to be read. The original file is stored unchanged and can be downloaded again at any time.

The readers handle common resume layouts (`js/resume-readers.js`, `js/docx-export.js`, `js/resume-formats.js`):

- **Two-column templates** (a sidebar beside the main column): each column is read top to bottom, left column first. The name and title over both columns stay at the top. Right-aligned dates and a date column on the left are kept on the same line as their job.
- **Text boxes and sidebars** in Word, OpenDocument and Rich Text: read once (Word also stores an old copy of each box, which is skipped), as a block before the next section heading.
- **Tables:** read row by row.
- **Name and contact details in the page header or footer:** added at the top when the body doesn't have them.
- **Icons:** icon-font symbols (phone, envelope, pin) are dropped; Symbol and Wingdings bullets become "•". Ligatures (ﬁ, ﬂ) and invisible characters are cleaned up.
- **Spaced-out headings** (`S K I L L S`) are joined back into words.
- **Different heading names**, such as Areas of Expertise, Relevant Experience, Education & Training, or Summary of Qualifications.
- **Scans and photos:** read with on-device text recognition ([Tesseract](https://github.com/naptha/tesseract.js), Apache-2.0, loaded from jsDelivr when needed; the site's Content Security Policy allows WebAssembly for this).

After each upload, a **reading check** shows the sections, word count, and contact details that were found. It also warns about anything missing or unusual, such as no Experience heading, very little text, or text read from a scan.

Tailored .docx downloads edit your original Word file in place, including text-box text. Other file types download in a clean standard layout. Tailored versions of a PDF resume download as PDF, DOCX, or TXT with its spacing intact; the original PDF's fonts and graphics are not reproduced.

## Find page filters

The main search accepts job titles or company names, separated by commas; company-name hits are labeled **Company match** and rank with direct role matches. Matching is whole-word (so "AI" no longer matches "maintenance"), understands common abbreviations and synonyms (ML / machine learning, Sr. / Senior, SDE / software engineer, BI / business intelligence), ignores company suffixes (Inc, LLC), and tolerates small typos. Related titles (for example, Machine Learning Engineer for a Data Scientist search) rank after direct matches. Put a title in "quotes" to require it exactly, and prefix a word with - to exclude titles containing it. The matching logic lives in `js/search-relevance.js`. The filter row sits directly under the search bar. Results can be narrowed by job board (all boards or a single board), years of experience required, workplace (remote, hybrid, on-site), job type, experience level, posting age, and match score, plus a title/company search. Workplace, job type, level, and years are read from each posting's location, tags, and description, so postings that don't state them are excluded when that filter is set. Jobs can be hidden from results and viewed again under **Hidden jobs**.

## Location search

Under the search box, next to the state box, are a **City, town or ZIP code** box, a distance menu and a **Near me** button.

- **Place and distance:** type a place (suggestions appear as you type; the state box decides between towns that share a name, e.g. Springfield + Illinois) and choose **Only this place** or **within 10, 15, 20, 25, 35, 50, 75 or 100 miles**. The setting is 25 miles until you change it.
- **Precise results:** only postings that name a town inside that distance are shown. Postings that name no town (remote, a whole state, “multiple locations”, or nothing) are left out, so every result can be placed on the map. Distance is measured between town centres, cards show it (“· 7 mi away”), and **Nearest first** is added to the sort menu. **Only this place** keeps postings that name that town (for New York, its five boroughs too). A place search replaces the state box's scope; clear the place (×) to go back to it. A state, “USA” or “remote” typed in the place box is not guessed at: the page says to use the state box.
- **Near me:** asks the browser for your location once and searches around it. The position is rounded to about half a mile and kept only in the open tab: it is not saved to the account and never sent to the server or to a job board. Boards are asked about the nearest town by name. The site's `Permissions-Policy` header allows location for this site only (`geolocation=(self)`).
- **What each source is asked:** Dice gets the place (the town, or the ZIP code as typed) and the distance in miles, for on-site and hybrid jobs (Dice ignores the distance for remote jobs and would otherwise return every remote job in the country). Jooble, Google Jobs, USAJOBS and Adzuna get the town and their own closest distance setting. The job index and company career sites are narrowed in the browser. The links to LinkedIn, Indeed, ZipRecruiter, Dice and Google open the same place and distance on those sites. When a board is given a town for a ZIP code or Near me search, the town's centre is a little way from the real centre, so that gap is added to the distance asked for; the results are then narrowed to the real distance.
- **Saved for next time:** the typed place and the distance are saved with your other settings. A Near me search is not.

How it works: job locations are free text (“Austin, TX”, “US-CA-San Francisco”, “Greater Boston Area”, “New York, NY / Austin, TX”). `js/geo-search.js` matches each one to a town with coordinates and measures the distance in the browser; `js/place-search.js` runs the boxes on the page. A town written without a state counts only when the name clearly means one U.S. town (“Austin” yes, “Springfield” no), and names shared with a sizeable place abroad (“Cambridge”, “Paris”) are not guessed. Checked against the 1.4 million postings of the job index: about 41% name a town the app can place; the rest are remote, state-wide, abroad or give no location, and a place search leaves them out.

Place data: `data/us-places.json` (34,451 U.S. cities, towns and named places) and `data/us-zips.json` (41,865 ZIP codes), loaded only when a place is used. Place names and coordinates come from [GeoNames](https://www.geonames.org/) (CC BY 4.0) through the `all-the-cities` npm package; ZIP codes and their post-office names come from the `zipcodes` npm package. To rebuild both files, run `npm i all-the-cities zipcodes` in a scratch folder, then `node scripts/build-places.mjs <that folder> data`.

## Accounts

Everyone signs in, and each person's profile, jobs, resumes, tailored versions and original resume files are private to their account.

- **Pages:** `/signin` and `/signup` (`signin.html`, `signup.html`, `auth.css`, `js/auth-pages.js`). The app (`index.html`) sends signed-out visitors to `/signin`.
- **Sign-up modes:** the first account created becomes the **owner**. After that sign-up is invite-only: the owner creates invite codes under the account menu → **Invite people**, and can switch sign-up to **Anyone (public)** or **closed** there.
- **Sign-in methods:** email + password, and Google sign-in once `GOOGLE_CLIENT_ID` is set in `wrangler.toml` (create an OAuth “Web application” client in Google Cloud with `https://the-looney-bin.pages.dev` as an authorized JavaScript origin).
- **Storage:** a Cloudflare D1 database bound as `DB` in `wrangler.toml`. Tables are created automatically on first use (`functions/_lib/core.js`). Data is stored one row per job/resume (`/api/state`); original DOCX/PDF files up to 1.9 MB are stored in `/api/files/:id`.
- **Sync:** the app keeps a copy in the browser for speed and saves changes to the account about a second after each change (`js/account-sync.js`). Signing in on another device loads everything; signing out removes the browser copy.
- **Moving old data:** data saved in a browser before accounts existed is moved into the first new account that signs in from that browser.
- **Account menu** (top-right avatar): change name or password, download a copy of your data, delete your account, sign out.

### Security

- Passwords are hashed with PBKDF2-SHA256 (100,000 iterations, per-user salt); minimum 10 characters.
- Sessions are random 256-bit tokens stored hashed, in an `HttpOnly; Secure; SameSite=Lax; __Host-` cookie, valid 30 days. Changing the password signs out other devices.
- Every `/api` request that changes data must come from the site itself (Origin check) and be JSON; everything except sign-in/sign-up requires a session, including AI tailoring and job-board lookups.
- Rate limits: sign-in 8 attempts per email and 30 per IP per 10 minutes; sign-up 10 per IP per hour; AI 60 requests per person per day (`AI_DAILY_LIMIT`).
- Every query is scoped to the signed-in user's id; size limits apply to every request, item and file.
- `_headers` sets a Content-Security-Policy, HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy and Permissions-Policy. Uploaded files are only ever served as downloads.
- Values from job feeds are escaped before display; ids are strictly encoded inside click handlers, and `javascript:`/`data:` links are blocked.
- **Confidentiality, integrity, availability:**
  - *Confidentiality* — each account's data is readable only with that account's session; the admin manages access (invites, suspend/restore) but has no way in the app to open anyone else's resumes, jobs or files.
  - *Integrity* — every change is validated and tied to the signed-in user; each account has a sign-in activity log (sign-ins, failed attempts, password changes) and can sign out all other devices.
  - *Availability* — a copy is kept in the browser so the app works through connection drops and retries saving; anyone can download their data; the admin account can't be suspended or deleted while others exist.
- The first account is the **admin** (stored as role `owner`).
- Not yet included: “forgot password” emails (needs an email-sending service).
