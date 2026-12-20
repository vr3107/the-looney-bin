# Easy Apply

Easy Apply lets job seekers apply from The Looney Bin to jobs at companies that connected their hiring system. Applications go straight into the company's own Greenhouse or Lever account, the same way LinkedIn Easy Apply and Built In work.

## For job seekers

- Open jobs at connected companies appear in search with an **Easy Apply** tag.
- In a job's details, press **⚡ Easy Apply**. A short form opens:
  - Your name, email and phone are filled in from your profile.
  - Choose the resume to send. A version tailored for that job is listed first. Tailored Word resumes keep your original file's formatting.
  - Add an optional cover letter and answer the company's questions.
- Nothing is sent until you press **Submit application**. The job then moves to Applied in your tracker, with the exact resume you sent.
- Limits: one Easy Apply per job, and 25 a day.
- Lever doesn't share a company's extra questions with other sites, so Lever applications include the standard details only. A Greenhouse question that needs a file upload can't be answered through Easy Apply; the form says so and links to the company's own page.

## Recruiter accounts

Recruiters have their own account type and their own workspace, separate from the job search app:

- **Sign up:** at `/recruiters/signup`, or choose **Recruiter** on the sign-up page. An invite made **For a recruiter** always creates a recruiter account.
- **Company, website and work email:** recruiters sign up with their company's name, its website, and their work email on that website's domain. For example, `acme.com` needs `you@acme.com` or an address on a subdomain such as `careers.acme.com`. Personal email services such as Gmail, Yahoo, Outlook.com and iCloud are refused, and the server enforces all of this as well as the page.
- **Confirming the email:** the confirmation email has a one-time link and a 6-digit code (5 tries), both valid for 48 hours. Using either one cancels the other. **Send a new email** replaces both. Until the email is confirmed, the account can't connect companies; the server refuses. Signing up with a Google work account counts as confirmed.
- **What the site owner sees:** each recruiter's company and whether their work email is confirmed, both in the people list and next to every company connection waiting for approval.
- **Sign in:** at `/recruiters/signin`, or choose **Recruiter** on the sign-in page. Recruiters always land in the recruiter workspace at `/recruiter`, and job seekers always land in the job search app, whichever sign-in page they used.
- **What the workspace shows:** your connected companies, application counts (in all, the last 30 days, and per job), and your account settings.
- **What recruiter accounts can't use:** resumes, saved jobs, tailoring, job alerts, connected apps or Easy Apply as an applicant. The server refuses these, not just the menus.
- **The site owner:** a job seeker account with admin rights. It can also open the recruiter workspace from the account menu.

## For employers

Connecting takes about 5 minutes, in the recruiter workspace › **Your companies** › **Connect a company**:

1. **Paste your careers page or any job link.** The Looney Bin finds your Greenhouse or Lever job board, your company name, and how many jobs are open. You can also enter the board name by hand.
2. **Create an apply-only key.** The form shows the exact steps for your hiring system, with a link to its guide. If someone else manages it, **Copy steps to send to your admin** copies the instructions for a message.
   - Greenhouse: Configure › Dev Center › API Credential Management › Create new API key, type **Job board**.
   - Lever (Super Admin): Settings › Integrations and API › API Credentials › Generate New Key, with only **Read posting**, **Read posting apply form** and **Apply to posting**.
3. **Paste the key and press Connect.** Extra spaces, quotes or a "Basic " prefix copied with the key are removed automatically.

**Company check:** when a recruiter connects a job board, The Looney Bin looks for it on the company's own website. It checks the home page, `/careers`, `/jobs`, `careers.` and `jobs.` addresses, and the careers link the recruiter pasted, if that's on the company domain. The result shows to the recruiter and to the site owner: either "✓ acme.com links to this job board" or "⚠ Not found on acme.com".

**Review in 24–48 hours:** new connections wait for the site owner's approval. Recruiters see "In review · usually 24–48 hours". The site owner gets an email for each new company, and a reminder if it's still waiting after 24 hours. In the approval list, anything over 48 hours is marked.

**Verified employer badge:** job seekers see **✓ Verified employer** on Easy Apply jobs when all three are true: the site owner approved the company, the recruiter confirmed a work email, and the job board was found on the company's website. If the board isn't on the website, the site owner can check the company another way (for example by phone or its LinkedIn page) and press **Mark checked**. The badge is kept out of the job's tags, so it doesn't affect match scores.

New connections wait for the site owner's approval. Once live, you see how many applications were sent. If your key stops working, the connection pauses and shows the error. Press **New key** to fix it.

**Inviting a recruiter:** the site owner creates an invite **For a recruiter** in Admin: people and invites. The link opens the recruiter sign-up, the account is a recruiter account, and the workspace opens the connect form on the first visit.

## Site owner

- **Faster emails (optional):** site emails (invites and email confirmations) are sent by the job-alerts run, which comes every 10 minutes. Add a Cloudflare secret `GITHUB_DISPATCH_TOKEN` to send them within a minute or two. Use a fine-grained GitHub token with **Actions: Read and write** on this repository only; it can be the same kind as the one used by cron-job.org.

- **Turning Easy Apply on:** add a Cloudflare Pages secret named `EMPLOYER_KEY_SECRET` (Settings › Variables and Secrets › Add, type Secret, Production) with a long random value (at least 32 characters). Keys are encrypted with it. If it's changed or deleted, saved keys can't be read and each company must add its key again.
- **Approving companies:** approve connections in **People and invites › Easy Apply companies**. Approve only companies you trust, because applicants' resumes go to whichever hiring system the key belongs to.
- **Connecting your own companies:** connections you add are live right away.

## Security

- **Key storage:** keys are encrypted with AES-256-GCM, and each key is tied to its own connection. Keys are never sent to any browser, and are used only on the server to send applications.
- **Pausing:** a refused key pauses the connection automatically.
- **Who can submit:** applications can be sent only by a signed-in person, from The Looney Bin's own pages, with a resume up to 5 MB (PDF, Word, RTF or text).
- **What employers see:** they see only their own connection and application counts, never applicants' data through The Looney Bin.
- **Account deletion:** deleting an account removes the company connections it added and its Easy Apply history.
