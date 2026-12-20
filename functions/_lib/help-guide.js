// What the help assistant knows: short how-to sections about The Looney Bin, for job seekers,
// recruiters or both. The assistant answers only from the sections that best match the question
// (retrieval-augmented generation), so keep these accurate when features change.
export const HELP = [
  // ---- Everyone
  { who: "all", title: "Sign in, sign up and account types", text: "There are two kinds of accounts. Job seekers sign in at /signin. Recruiters sign in at /recruiters/signin (or the Recruiter tab on the sign-in page). New sign-ups may need an invite code from the site owner. Recruiters must sign up with a work email on their company's website domain and confirm it with the emailed link or 6-digit code." },
  { who: "all", title: "Forgot password", text: "On the sign-in page, click Forgot password? (or go to /reset). Enter your email; you get an email with a link and a 6-digit code. Use either one within 60 minutes to choose a new password. A new request cancels the old one. Five wrong codes use it up. After a reset every device is signed out and connected apps are disconnected, and you get an email saying the password changed. Emails can take a few minutes; check spam." },
  { who: "all", title: "Change password, sign out other devices, delete account", text: "Open Account settings from your avatar (top right). There you can change your password, see recent sign-ins, sign out every other device, and delete your account. Deleting removes your data, files and connections for good." },
  { who: "all", title: "Privacy and security", text: "Your account and everything in it are private to you. Admins cannot see other people's resumes. Resumes are only sent to the AI when you ask for tailoring or a cover letter. This help chat is not saved; feedback you send is saved so the team can read it. Never share your password or reset codes; The Looney Bin will never ask for them." },
  { who: "all", title: "Send feedback or report a bug", text: "Open this help button and choose the Feedback tab. Pick a type (bug, idea, question, praise), optionally rate your experience, and describe it. The site owner reads every message. You can see your past feedback and its status in the same tab." },
  { who: "all", title: "Connect Claude or Meta Muse (MCP)", text: "The Looney Bin has an MCP server at https://the-looney-bin.pages.dev/mcp. Add it as a custom connector in Claude, or ask Meta Muse to build a custom connector to that address, then sign in and press Allow. Choose read-only or read and changes. Remove a connection any time under Account settings › Connected apps." },

  // ---- Job seekers
  { who: "seeker", title: "Upload resumes", text: "Go to My profile and upload resumes: DOCX, PDF, DOC, ODT, RTF, TXT, HTML, and scanned files (read with OCR). You can keep several resumes. After upload, a reading check shows what was read so you can fix anything missed. Each resume gets its own match scores." },
  { who: "seeker", title: "Find roles (job search)", text: "Open Find roles. Type one or more job titles or company names separated by commas, e.g. Data Engineer, Analytics Engineer. Direct title matches rank first, then related roles. Choose a location: United States, a state, a city or ZIP, Remote (US) or Hybrid, or Near me. Filter by posting age (last 10 hours up to one month), job board, workplace, job type, level, years of experience and match score. Put a title in quotes to require it exactly; put - before a word to exclude it. Sources include Jobicy, Arbeitnow, Remote OK, Remotive, company job boards and Dice; LinkedIn, Indeed, ZipRecruiter and Google Jobs open as external searches." },
  { who: "seeker", title: "Match score: how it is calculated", text: "Each match % compares the job with your resume. Skills 45 points: skills named in the job; full credit when shown in your Experience or Projects, 80% if only in the summary, 60% if only in the skills list. Job keywords 15, job title 15 (full when it is a title you held or your headline), years of experience 15 (from the dates in your Experience section; Senior/Lead titles imply years when the posting gives none), education 5, format 5. Each must-have skill with no evidence costs 4 more points (up to 16). Parts the job doesn't ask about give their points to skills. Synonyms count (Postgres = PostgreSQL, k8s = Kubernetes). Click a job to see the full breakdown." },
  { who: "seeker", title: "Raise my match score", text: "Open the job and read the breakdown. Skills marked in yellow are only in your summary or skills list: if you really used them at work, mention them in an Experience bullet. Red skills are missing: add them only if true. Add the job title to your headline if it matches roles you've held, and make sure every job has a date range. Then use Update resume for this job to tailor." },
  { who: "seeker", title: "Tailor a resume to a job", text: "Open a job and click Update resume for this job (or Prepare draft). The AI rewrites the summary, skills and experience bullets for that job without inventing experience, skills or qualifications. You see the original and tailored resume side by side with additions, removals and unchanged text marked, and the score before and after. You can edit the tailored version, add true facts that were missing, accept or skip each change, and download it in the original format (DOCX formatting is preserved as closely as possible). Each job keeps its own tailored version." },
  { who: "seeker", title: "Cover letters", text: "From a job, choose Cover letter to draft one from your resume and the posting. Edit it before using it; it never adds experience you don't have." },
  { who: "seeker", title: "Track applications", text: "Save a job to add it to Applications. When you apply, choose which resume you sent (source or tailored) and click Mark applied with this resume. The tracker keeps the status (Saved, Applied, Interview, Offer, Rejected), the date, the exact resume used, and the link to the original posting." },
  { who: "seeker", title: "Applied before warning", text: "If you already applied to a company, search cards show ✓ Applied (same job) or Applied to Company before (another job there). Job details and the Easy Apply form list each earlier application with the job, date and resume. Before an Apply link opens, the app asks you to confirm." },
  { who: "seeker", title: "Easy Apply", text: "Jobs with an Easy Apply badge come from companies that connected their hiring system. Click Easy Apply, answer the company's questions, pick a resume, and submit; the application goes straight to the company and is recorded in your tracker. Verified employer means the company's domain was checked. Limit: one application per job and 25 a day." },
  { who: "seeker", title: "Job alerts", text: "Open Job alerts to get emails or browser notifications when new jobs match your searches. Alerts run through the day, and a 6 PM recap email lists every match sent that day, best match first." },
  { who: "seeker", title: "Picked for you (learning)", text: "The app learns from what you save, apply to, interview for and hide. After at least 5 positive and 5 negative examples, a small model trained in your browser ranks jobs: choose Sort › Picked for you. A ★ badge says why. My profile › How your search is learning shows what it learned and how accurate it is, and has Reset learning." },
  { who: "seeker", title: "Hide jobs", text: "Hide a job from results with its hide button. See and restore them under Hidden jobs. Hiding also teaches Picked for you what you don't want." },
  { who: "seeker", title: "Add a job from a link", text: "Use + Add a job and paste a posting's link (company career pages, Greenhouse, Lever, Workday and more) to import it, or paste the description by hand." },

  // ---- Recruiters
  { who: "recruiter", title: "Recruiter workspace", text: "After signing in as a recruiter you land on /recruiter. First confirm your work email (link or 6-digit code from the email). Then connect your company's job board for Easy Apply, see applications per job, and manage settings." },
  { who: "recruiter", title: "Connect Greenhouse or Lever (Easy Apply)", text: "In the recruiter workspace, click Connect a job board. Choose Greenhouse or Lever, enter your board name and the API key (Greenhouse Job Board API key, or a Lever key limited to reading postings and Apply To Posting). Keys are encrypted. Your open jobs then appear to job seekers with an Easy Apply button, and applications, with the resume attached, go straight into your hiring system." },
  { who: "recruiter", title: "Company verification and review", text: "Your work email must be on your company's website domain. The site checks whether your company website links to the job board you connect. The site owner reviews each new connection within 24–48 hours. Approved companies whose domain checks out get a Verified employer badge on their jobs." },
  { who: "recruiter", title: "Pause, resume or remove a connection", text: "In the recruiter workspace each connected board has Pause, Resume and Remove. Paused boards stop showing Easy Apply. If your hiring system refuses the key, the connection is paused automatically; add a new key to resume." },
  { who: "recruiter", title: "Recruiter verification email didn't arrive", text: "Check spam, then use Send a new email in the workspace's verification card (up to 5 a day). The link and code expire in 48 hours; a new email replaces the old one." },
];

const STOP = new Set("a an the to of in on for and or is are do does how can i my me you your what where when why with it this that be at from by as there".split(" "));
const words = (s) => String(s || "").toLowerCase().match(/[a-z0-9+#]+/g)?.filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w)) || [];

// The sections that best fit a question, for this kind of account.
export function helpSections(question, accountType, k = 4) {
  const q = new Set(words(question)),
    mine = HELP.filter((s) => s.who === "all" || s.who === (accountType === "recruiter" ? "recruiter" : "seeker"));
  const scored = mine
    .map((s) => {
      const t = words(s.title),
        b = words(s.text);
      let score = 0;
      for (const w of q) score += (t.includes(w) ? 3 : 0) + (b.includes(w) ? 1 : 0);
      return { s, score };
    })
    .sort((a, b) => b.score - a.score);
  const hits = scored.filter((x) => x.score > 0).slice(0, k).map((x) => x.s);
  return hits.length ? hits : mine.slice(0, 2);
}
