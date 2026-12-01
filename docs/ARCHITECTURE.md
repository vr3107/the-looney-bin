# How The Looney Bin works

Flowcharts of the app's main paths. GitHub draws them from the Mermaid text below; to change one, edit the text.

**Contents:** [Overview](#overview) · [Job search](#job-search) · [Resume tailoring](#resume-tailoring) · [Applying and tracking](#applying-and-tracking) · [Accounts and saving](#accounts-and-saving) · [Daily job index](#daily-job-index) · [Files](#where-the-code-lives)

## Overview

```mermaid
flowchart LR
    U([You, in the browser]) --> APP["The app<br/>index.html · styles.css · js/"]
    APP -->|"public job boards<br/>(read directly)"| PUB[("Greenhouse · Lever · Ashby<br/>SmartRecruiters · Workable<br/>Remote OK · Remotive · Jobicy · Arbeitnow<br/>HN Who is hiring")]
    APP -->|"/api/* (signed in)"| FN["Cloudflare Pages Functions<br/>functions/api/"]
    APP -->|daily snapshot| IDX[("Job index<br/>looney-bin-jobs.pages.dev")]
    FN --> DB[("Cloudflare D1<br/>accounts · jobs · resumes · files")]
    FN --> AI["AI providers<br/>Groq → Workers AI"]
    FN --> SRV[("Boards that need a server<br/>Dice · Workday · Google Jobs<br/>USAJOBS · Jooble · Adzuna · Himalayas")]
    GH["GitHub main branch"] -->|auto-deploy| CF["Cloudflare Pages"]
    CF -.serves.-> APP
    CF -.runs.-> FN
```

## Job search

```mermaid
flowchart TD
    A["Type roles (comma-separated)<br/>+ place, radius, posting age, remote/hybrid"] --> B["Split roles and add related titles<br/>js/search-relevance.js"]
    B --> IDX["Job index for these roles<br/>js/job-index.js"]
    B --> PUB["Public feeds<br/>js/job-search.js"]
    B --> HN["HN Who is hiring<br/>js/company-jobs.js"]
    B --> YC["Y Combinator startups<br/>data/yc-boards.json → their own boards"]
    B --> SRV["/api/boards · /api/dice-search<br/>server-side boards"]
    IDX --> CO["Company career sites<br/>followed + up to 150 picked from the index<br/>Greenhouse · Lever · Ashby · …"]
    IDX --> WD["/api/workday<br/>40 employers + up to 80 picked"]
    PUB & HN & YC & SRV & CO & WD --> M["Merge duplicates<br/>(same posting on several boards keeps every link)"]
    IDX --> M
    M --> F{"Filters<br/>place · radius · age · work type ·<br/>board · related titles on/off"}
    F --> R["Rank: direct title matches first,<br/>then related, then broader roles"]
    R --> S["Match % for each resume<br/>js/ats-score.js"]
    S --> C["Job cards<br/>js/job-cards.js"]
    C --> D["Job window: description, score breakdown,<br/>upload resume, download, tailor, save<br/>js/job-details.js · js/job-resume-tools.js"]
```

**Match score** (`js/ats-score.js`): skills 40 · job keywords 20 · title 15 · years of experience 10 · education 5 · resume format 10. Skills count when the exact phrase, nearby words, or equivalent wording appears in the resume.

## Resume tailoring

```mermaid
flowchart TD
    A["Pick a job + base resume<br/>js/tailor-studio.js"] --> B["Number resume lines,<br/>mark sections and role headers"]
    B --> L{"Long resume?<br/>(45+ lines)"}
    L -- yes --> P["Two halves sent at once"]
    L -- no --> Q["One request"]
    P & Q --> T["/api/tailor<br/>functions/api/tailor.js"]
    T --> AI{"AI providers in order"}
    AI -->|"Groq models"| E["Line edits as JSON<br/>(replace · insert · delete, with reasons)"]
    AI -->|"busy or over quota"| W["Cloudflare Workers AI"] --> E
    E --> V["Check every edit<br/>js/ai-tailoring.js"]
    V --> X1["Rejected: changes job titles, dates, companies,<br/>contact lines; numbers not in the resume"]
    V --> X2["Held for review: skills not in the resume,<br/>new bullets, different work, dropped skills"]
    V --> OK["Applied automatically"]
    OK & X2 --> SBS["Side-by-side view: original vs tailored<br/>added / removed / unchanged marked<br/>js/tailored-resume-editor.js"]
    SBS --> SC{"Score reached target?"}
    SC -- "no, up to 3 rounds" --> T
    SC -- yes --> ED["Edit by hand · accept or reject each change<br/>score recalculates after edits"]
    ED --> SAVE["Save tailored version for this job<br/>(updates it; history kept)<br/>js/application-history.js"]
    SAVE --> DL["Download<br/>js/resume-formats.js · js/docx-export.js"]
    DL --> DOCX["Word: original .docx with changed text<br/>(formatting kept)"]
    DL --> PDF["PDF / rebuilt Word: plain one-column ATS layout"]
    DL --> TXT[".txt"]
```

## Applying and tracking

```mermaid
flowchart LR
    S["Save a job<br/>(search result or pasted link)"] --> J[("Your jobs")]
    L["Paste a job link<br/>js/add-job-link.js"] --> API["/api/job-from-link<br/>reads title, company, ID,<br/>description, salary"]
    API --> J
    J --> ST{"Status"}
    ST --> SV["Saved"] --> AP["Applied<br/>records the exact resume version used"] --> IN["Interview"] --> OF["Offer"]
    ST --> RJ["Rejected"]
    J --> LINK["Direct link to the original posting"]
    J --> CL["Cover letter<br/>js/cover-letter.js → /api/tailor"]
```

## Accounts and saving

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (app + local copy)
    participant M as /api/_middleware.js
    participant F as Pages Function
    participant D as D1 database
    B->>M: request with __Host- session cookie
    M->>M: same-site Origin check, JSON only, size limits
    M->>D: look up hashed session token
    alt no valid session
        M-->>B: 401 → redirected to /signin
    else signed in
        M->>F: request + your user id
        F->>D: read or write only rows for your user id
        F-->>B: response (security headers added)
    end
    Note over B,D: About a second after any change, js/account-sync.js sends the changed jobs/resumes to /api/state.<br/>Original resume files go to /api/files/:id. Another tab or device merges changes instead of overwriting them.
```

**Roles:** the first account is the admin (`owner`): invites people, switches sign-up between invite-only / public / closed, suspends or restores accounts (`/api/admin/*`). The admin can't open other people's resumes, jobs or files.

## Daily job index

```mermaid
flowchart LR
    GA["GitHub Action<br/>.github/workflows/jobs-index.yml<br/>(daily)"] --> SC["scripts/build-jobs-index.mjs<br/>reads company job boards"]
    SC --> OUT["Index files split by role"]
    OUT --> HOST["looney-bin-jobs.pages.dev"]
    HOST --> APP["js/job-index.js loads only<br/>the parts for your search"]
```

Other data builders (run by hand when the data needs a refresh):

| Script | Builds | From |
|---|---|---|
| `scripts/build-places.mjs` | `data/us-places.json`, `data/us-zips.json` | U.S. place and ZIP data |
| `scripts/build-yc-boards.mjs` | `data/yc-boards.json` | yc-oss/api company list + each company's public job board |

## Where the code lives

| Area | Browser (`js/`) | Server (`functions/`) |
|---|---|---|
| Search | `job-search.js`, `company-jobs.js`, `job-index.js`, `search-relevance.js`, `geo-search.js`, `place-search.js`, `location-matching.js` | `api/boards.js`, `api/dice-search.js`, `api/workday.js`, `api/detect-careers.js` |
| Job cards and window | `job-cards.js`, `job-details.js`, `job-resume-tools.js`, `save-button.js`, `add-job-link.js` | `api/job-from-link.js` |
| Resumes | `resume-library.js`, `profile-resumes.js`, `resume-analysis.js`, `resume-matching.js`, `resume-formats.js`, `docx-export.js` | `api/files/[id].js` |
| Scoring and tailoring | `ats-score.js`, `ai-tailoring.js`, `tailor-studio.js`, `tailored-resume-editor.js`, `tailoring-controls.js`, `cover-letter.js` | `api/tailor.js` |
| Tracking | `application-history.js`, `app-core.js` | |
| Accounts | `auth-pages.js`, `account-boot.js`, `account-store.js`, `account-sync.js` | `api/_middleware.js`, `api/auth/[action].js`, `api/admin/[action].js`, `api/state.js`, `_lib/core.js`, `_lib/net.js` |
