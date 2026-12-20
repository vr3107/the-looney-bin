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

## For employers

Connecting takes about 5 minutes, in **Account settings › Easy Apply for employers › Connect a company**:

1. **Paste your careers page or any job link.** The Looney Bin finds your Greenhouse or Lever job board, your company name, and how many jobs are open. You can also enter the board name by hand.
2. **Create an apply-only key.** The form shows the exact steps for your hiring system, with a link to its guide. If someone else manages it, **Copy steps to send to your admin** copies the instructions for a message.
   - Greenhouse: Configure › Dev Center › API Credential Management › Create new API key, type **Job board**.
   - Lever (Super Admin): Settings › Integrations and API › API Credentials › Generate New Key, with only **Read posting**, **Read posting apply form** and **Apply to posting**.
3. **Paste the key and press Connect.** Extra spaces, quotes or a "Basic " prefix copied with the key are removed automatically.

New connections wait for the site owner's approval. Once live, you see how many applications were sent. If your key stops working, the connection pauses and shows the error. Press **New key** to fix it.

**Inviting a recruiter:** the site owner creates an invite **For a recruiter** in Admin: people and invites. The invite link opens this setup right after sign-up, and the emailed invite explains Easy Apply.

## Site owner

- **Turning Easy Apply on:** add a Cloudflare Pages secret named `EMPLOYER_KEY_SECRET` (Settings › Variables and Secrets › Add, type Secret, Production) with a long random value (at least 32 characters). Keys are encrypted with it. If it's changed or deleted, saved keys can't be read and each company must add its key again.
- **Approving companies:** approve connections in **People and invites › Easy Apply companies**. Approve only companies you trust, because applicants' resumes go to whichever hiring system the key belongs to.
- **Connecting your own companies:** connections you add are live right away.

## Security

- **Key storage:** keys are encrypted with AES-256-GCM, and each key is tied to its own connection. Keys are never sent to any browser, and are used only on the server to send applications.
- **Pausing:** a refused key pauses the connection automatically.
- **Who can submit:** applications can be sent only by a signed-in person, from The Looney Bin's own pages, with a resume up to 5 MB (PDF, Word, RTF or text).
- **What employers see:** they see only their own connection and application counts, never applicants' data through The Looney Bin.
- **Account deletion:** deleting an account removes the company connections it added and its Easy Apply history.
