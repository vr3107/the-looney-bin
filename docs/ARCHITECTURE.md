# How The Looney Bin works

Two views: [how the app works](#overview) (what happens step by step) and [how the files connect](#how-the-files-connect) (which code file uses which). GitHub draws the diagrams from the Mermaid text below; to change one, edit the text.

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
| Resumes | `resume-library.js`, `profile-resumes.js`, `resume-analysis.js`, `resume-matching.js`, `resume-formats.js`, `docx-export.js`, `resume-readers.js` | `api/files/[id].js` |
| Connected apps (MCP) | `account-sync.js` (Connected apps in Account settings), `auth-pages.js` (sign-in returns to the consent page) | `mcp.js`, `oauth/authorize.js`, `oauth/token.js`, `oauth/register.js`, `oauth/revoke.js`, `.well-known/*`, `api/connections.js`, `_lib/oauth.js`, `_lib/mcp-tools.js`, `_lib/match-core.generated.js` |
| Easy Apply and recruiters | `easy-apply.js` (button and form for job seekers), `employer-connect.js` (company connections, owner approvals), `recruiter.js` + `recruiter.html` (recruiter workspace), `auth-pages.js` (job seeker / recruiter sign-in), `account-boot.js` (sends recruiters to their workspace) | `api/employers.js`, `api/easy-apply/[action].js`, `_lib/employers.js` |
| Learning from you | `learning.js` (signals, model, "Picked for you", panel) | — (runs in the browser; saved in the account data) |
| AI v2 agents | `ai-tasks.js` (Deep match analysis, Admin › AI) | `_lib/ai/*` (runtime, agents, orchestrator), `api/ai/*`; see [AI_ARCHITECTURE.md](AI_ARCHITECTURE.md) |
| Applied before | `applied-before.js` (badges, details note, Apply-link check), `easy-apply.js` (note in the form) | `_lib/mcp-tools.js` (`applied_to_company_before`) |
| Scoring and tailoring | `ats-score.js`, `ai-tailoring.js`, `tailor-studio.js`, `tailored-resume-editor.js`, `tailoring-controls.js`, `cover-letter.js` | `api/tailor.js` |
| Tracking | `application-history.js`, `app-core.js` | |
| Accounts | `auth-pages.js`, `account-boot.js`, `account-store.js`, `account-sync.js` | `api/_middleware.js`, `api/auth/[action].js`, `api/admin/[action].js`, `api/state.js`, `_lib/core.js`, `_lib/net.js` |

---

# How the files connect

The flowcharts above follow what happens when you use the app. The ones below show how the code files depend on each other. They were generated from the code: an arrow **A → B** means file A calls a function or reads a value that file B defines.

**Contents:** [Layers](#layers) · [Script load order](#script-load-order) · [Between groups](#between-groups) · [Search files](#search-files) · [Resume and tailoring files](#resume-and-tailoring-files) · [Account files](#account-files) · [Browser to server](#browser-to-server) · [Every connection](#every-connection)

## Layers

```mermaid
flowchart TD
    subgraph PAGES["Pages"]
        IDX["index.html<br/>(the app)"]
        SI["signin.html · signup.html"]
    end
    subgraph BROWSER["Browser code — js/"]
        BOOT["account-store.js · account-boot.js<br/>load first, before the page draws"]
        CORE["app-core.js<br/>shared state and helpers"]
        FEAT["Search · Resume and tailoring files<br/>load in order, each adding to the ones before"]
        SYNC["account-sync.js<br/>loads last"]
        AUTH["auth-pages.js"]
    end
    subgraph SERVER["Server code — functions/"]
        MW["api/_middleware.js<br/>sign-in, origin and size checks for every /api call"]
        EP["api/*.js endpoints"]
        LIB["_lib/core.js · _lib/net.js"]
    end
    DB[("D1 database")]
    EXT[("AI providers · job boards")]
    IDX --> BOOT --> CORE --> FEAT --> SYNC
    SI --> AUTH
    SI --> BOOT
    FEAT -->|fetch /api/...| MW
    SYNC -->|fetch /api/...| MW
    AUTH -->|fetch /api/auth| MW
    MW --> EP --> LIB
    LIB --> DB
    EP --> EXT
    FEAT -->|public job boards, read directly| EXT
```

## Script load order

The browser files are plain scripts that share one global scope, so **order matters**: a file can wrap or replace a function from a file loaded before it. `index.html` loads them in this order:

1. `account-store.js`, `account-boot.js` — run immediately: check the session and load your saved data
2. `app-core.js` — shared state (`data`), saving, toasts, page rendering
3. `add-job-link.js` — replaces the "Add job" window with one that reads a pasted link
4. `job-details.js` · `location-matching.js` · `geo-search.js` · `resume-matching.js` · `profile-resumes.js`
5. `search-relevance.js` · `job-search.js` · `company-jobs.js` · `job-index.js`
6. `save-button.js` · `job-cards.js` · `place-search.js`
7. `resume-library.js` · `resume-analysis.js` · `docx-export.js` · `resume-formats.js` · `resume-readers.js` (every file type, reading check)
8. `application-history.js` · `tailored-resume-editor.js` · `job-resume-tools.js` · `tailoring-controls.js`
9. `ats-score.js` · `ai-tailoring.js` · `cover-letter.js` · `tailor-studio.js` · `job-alerts.js` · `easy-apply.js`
10. `account-sync.js` — last: starts syncing once everything else is ready

Steps 2–10 use `defer`, so they run after the page is parsed, in this order.

## Between groups

How many different functions each group uses from another group.

```mermaid
flowchart LR
    C["app-core.js<br/>shared state and helpers:<br/>data, persist, toast, renderJobs, openDetails …"]
    S["Search files (12)"]
    R["Resume and tailoring files (13)"]
    A["Account files (4)"]
    A -->|"2 functions"| C
    A -->|"3 functions"| R
    C -->|"1 functions"| A
    R -->|"1 functions"| A
    R -->|"10 functions"| C
    R -->|"20 functions"| S
    S -->|"17 functions"| C
    S -->|"5 functions"| R
```

## Search files

Arrows inside the search group. `geo-search.js` provides `geoCore` (place lookup, distances); `job-details.js` is used by the tailoring files (`makeDraft`).

```mermaid
flowchart TD
    search_relevance["search-relevance.js"]
    job_search["job-search.js"]
    company_jobs["company-jobs.js"]
    job_index["job-index.js"]
    location_matching["location-matching.js"]
    geo_search["geo-search.js"]
    place_search["place-search.js"]
    resume_matching["resume-matching.js"]
    job_cards["job-cards.js"]
    job_details["job-details.js"]
    save_button["save-button.js"]
    add_job_link["add-job-link.js"]
    add_job_link --> company_jobs
    company_jobs --> job_cards
    company_jobs --> job_index
    company_jobs --> job_search
    company_jobs --> resume_matching
    company_jobs --> search_relevance
    job_cards --> resume_matching
    job_cards --> search_relevance
    job_index --> company_jobs
    job_index --> job_cards
    job_index --> job_search
    job_index --> search_relevance
    job_search --> company_jobs
    job_search --> geo_search
    job_search --> job_cards
    job_search --> location_matching
    job_search --> place_search
    job_search --> resume_matching
    job_search --> search_relevance
    place_search --> geo_search
    resume_matching --> location_matching
    save_button --> job_search
```

## Resume and tailoring files

`resume-analysis.js` and `resume-library.js` are the shared base; `tailor-studio.js` sits on top and uses almost everything.

```mermaid
flowchart TD
    resume_library["resume-library.js"]
    profile_resumes["profile-resumes.js"]
    resume_formats["resume-formats.js"]
    docx_export["docx-export.js"]
    resume_readers["resume-readers.js"]
    resume_analysis["resume-analysis.js"]
    ats_score["ats-score.js"]
    ai_tailoring["ai-tailoring.js"]
    tailoring_controls["tailoring-controls.js"]
    tailored_resume_editor["tailored-resume-editor.js"]
    tailor_studio["tailor-studio.js"]
    application_history["application-history.js"]
    cover_letter["cover-letter.js"]
    job_resume_tools["job-resume-tools.js"]
    ai_tailoring --> ats_score
    ai_tailoring --> docx_export
    ai_tailoring --> resume_analysis
    ai_tailoring --> tailoring_controls
    application_history --> resume_analysis
    application_history --> resume_library
    ats_score --> resume_analysis
    ats_score --> tailoring_controls
    cover_letter --> application_history
    cover_letter --> docx_export
    cover_letter --> resume_analysis
    cover_letter --> resume_formats
    cover_letter --> resume_library
    cover_letter --> tailoring_controls
    docx_export --> resume_analysis
    docx_export --> resume_library
    resume_readers --> docx_export
    resume_readers --> resume_formats
    resume_formats --> docx_export
    job_resume_tools --> docx_export
    job_resume_tools --> resume_analysis
    job_resume_tools --> resume_formats
    job_resume_tools --> resume_library
    profile_resumes --> resume_formats
    profile_resumes --> resume_library
    resume_analysis --> resume_library
    resume_formats --> docx_export
    resume_formats --> resume_analysis
    resume_formats --> resume_library
    resume_formats --> tailoring_controls
    resume_library --> profile_resumes
    resume_library --> resume_formats
    tailor_studio --> ai_tailoring
    tailor_studio --> application_history
    tailor_studio --> ats_score
    tailor_studio --> docx_export
    tailor_studio --> resume_analysis
    tailor_studio --> resume_library
    tailor_studio --> tailored_resume_editor
    tailored_resume_editor --> application_history
    tailored_resume_editor --> resume_analysis
    tailored_resume_editor --> resume_library
    tailoring_controls --> resume_analysis
```

## Account files

```mermaid
flowchart TD
    account_store["account-store.js"]
    account_boot["account-boot.js"]
    account_sync["account-sync.js"]
    auth_pages["auth-pages.js"]
    account_boot --> account_store
    account_sync --> account_boot
    account_sync --> account_store
    auth_pages --> account_store
```

## Browser to server

```mermaid
flowchart LR
    subgraph JS["Browser files"]
        as["account-store.js"]
        sy["account-sync.js"]
        ap["auth-pages.js"]
        al["add-job-link.js"]
        ai["ai-tailoring.js"]
        cl["cover-letter.js"]
        cj["company-jobs.js"]
        js["job-search.js"]
    end
    subgraph API["functions/api/ (all pass through _middleware.js)"]
        st["state.js"]
        fi["files/[id].js"]
        au["auth/[action].js"]
        ad["admin/[action].js"]
        jl["job-from-link.js"]
        ta["tailor.js"]
        bo["boards.js"]
        wd["workday.js"]
        dc["detect-careers.js"]
        di["dice-search.js"]
    end
    subgraph LIB["functions/_lib/"]
        core["core.js<br/>sessions, passwords, JSON, limits"]
        net["net.js<br/>safe outside fetches"]
    end
    as --> st
    sy --> st & fi & au & ad
    ap --> au
    al --> jl
    ai --> ta
    cl --> ta
    cj --> bo & wd & dc
    js --> di
    st & fi & au & ad --> core
    jl & dc --> net
    jl --> di
    core --> D1[("D1 database")]
    ta --> AIP["Groq · Workers AI"]
    bo & wd & di & net --> WEB["Job boards and career sites"]
```

`api/_middleware.js` uses `_lib/core.js` too (session check, origin check) and runs before every endpoint.

## Every connection

<details>
<summary>Table of all 103 file-to-file connections and the functions behind them</summary>

| File | Uses | Functions / values |
|---|---|---|
| `account-boot.js` | `account-store.js` | `lbCurrentUser`, `lbDataKey`, `lbFilesDb` |
| `account-sync.js` | `account-boot.js` | `LB_USER`, `LB_STORAGE_KEY`, `LB_FILES_DB` |
| `account-sync.js` | `account-store.js` | `lbReadJson`, `lbDocsFromData`, `lbHashes` |
| `account-sync.js` | `app-core.js` | `fillProfile`, `closeModal` |
| `account-sync.js` | `resume-library.js` | `storeResumeFile`, `getResumeFile`, `deleteResumeFile` |
| `add-job-link.js` | `app-core.js` | `openModal`, `closeModal`, `saveJob` |
| `add-job-link.js` | `company-jobs.js` | `companyBoards`, `workdayFromUrl`, `boardFromJobUrl` |
| `ai-tailoring.js` | `ats-score.js` | `atsTokens`, `atsTokStr`, `atsHas` |
| `ai-tailoring.js` | `docx-export.js` | `resumeIsPlace` |
| `ai-tailoring.js` | `job-search.js` | `plainText` |
| `ai-tailoring.js` | `resume-analysis.js` | `bulletPrefix`, `renderTailoringSuggestions`, `applyAllTailorSuggestions` |
| `ai-tailoring.js` | `tailoring-controls.js` | `jobloomSectionKey` |
| `app-core.js` | `account-boot.js` | `LB_STORAGE_KEY` |
| `application-history.js` | `app-core.js` | `fillProfile`, `renderJobs`, `renderTracker` |
| `application-history.js` | `resume-analysis.js` | `composedResume`, `diffLines`, `tailorResume` |
| `application-history.js` | `resume-library.js` | `resumeId`, `resumeDisplayName`, `ensureResumeLibrary` |
| `application-history.js` | `resume-matching.js` | `liveListings` |
| `ats-score.js` | `job-cards.js` | `jobYears` |
| `ats-score.js` | `job-search.js` | `plainText` |
| `ats-score.js` | `resume-analysis.js` | `jobScoreBreakdown` |
| `ats-score.js` | `search-relevance.js` | `searchTokens`, `coreTokens`, `SEARCH_MODIFIERS` |
| `ats-score.js` | `tailoring-controls.js` | `jobloomSectionKey` |
| `auth-pages.js` | `account-store.js` | `lbPullToLocal`, `lbAnonHasData`, `LB_ANON_KEY` |
| `company-jobs.js` | `app-core.js` | `openDetails` |
| `company-jobs.js` | `job-cards.js` | `searchRelatedTitles` |
| `company-jobs.js` | `job-index.js` | `indexCompanyName`, `loadJobIndex` |
| `company-jobs.js` | `job-search.js` | `plainText`, `baseJob`, `feedStats` |
| `company-jobs.js` | `resume-matching.js` | `liveListings` |
| `company-jobs.js` | `search-relevance.js` | `roleRelevance`, `relatedTitles` |
| `cover-letter.js` | `application-history.js` | `resumesForJob` |
| `cover-letter.js` | `docx-export.js` | `loadJSZip`, `wordParagraphText`, `replaceWordParagraph` |
| `cover-letter.js` | `job-details.js` | `makeDraft` |
| `cover-letter.js` | `job-search.js` | `plainText` |
| `cover-letter.js` | `resume-analysis.js` | `tailorResume` |
| `cover-letter.js` | `resume-formats.js` | `loadPdfLib`, `saveBlob`, `stripWordIds` |
| `cover-letter.js` | `resume-library.js` | `getResumeFile`, `resumeDisplayName` |
| `cover-letter.js` | `resume-matching.js` | `liveListings` |
| `cover-letter.js` | `search-relevance.js` | `searchTokens` |
| `cover-letter.js` | `tailoring-controls.js` | `jobloomSectionKey` |
| `docx-export.js` | `resume-analysis.js` | `composedResume` |
| `docx-export.js` | `resume-library.js` | `getResumeFile` |
| `resume-formats.js` | `docx-export.js` | `cleanResumeGlyphs`, `wordDocumentParts`, `wordSkipNode` |
| `resume-readers.js` | `docx-export.js` | `loadJSZip`, `wordDocumentParts`, `readWordDocxText`, `cleanResumeGlyphs`, `CONTACT_RE` |
| `resume-readers.js` | `resume-formats.js` | `readPdfText`, `loadPdfJs` |
| `resume-readers.js` | `tailoring-controls.js` | `jobloomSectionKey` |
| `job-cards.js` | `app-core.js` | `updateUI`, `searchBoards`, `renderJobs` |
| `job-cards.js` | `resume-library.js` | `activeResume` |
| `job-cards.js` | `resume-matching.js` | `saveLive`, `liveListings`, `liveResults` |
| `job-cards.js` | `search-relevance.js` | `quickJobMatch` |
| `job-details.js` | `app-core.js` | `openDetails` |
| `job-index.js` | `company-jobs.js` | `workdayFromUrl` |
| `job-index.js` | `job-cards.js` | `searchRelatedTitles` |
| `job-index.js` | `job-search.js` | `baseJob`, `feedStats` |
| `job-index.js` | `search-relevance.js` | `relatedTitles` |
| `job-resume-tools.js` | `app-core.js` | `openDetails` |
| `job-resume-tools.js` | `docx-export.js` | `downloadTailoredDocx` |
| `job-resume-tools.js` | `resume-analysis.js` | `composedResume` |
| `job-resume-tools.js` | `resume-formats.js` | `resumeDownloadOverride`, `downloadTailoredPdf`, `downloadTailoredTxt` |
| `job-resume-tools.js` | `resume-library.js` | `importResumeFiles` |
| `job-search.js` | `app-core.js` | `searchBoards`, `renderJobs`, `statusPill` |
| `job-search.js` | `company-jobs.js` | `loadExtraJobSources` |
| `job-search.js` | `geo-search.js` | `geoCore` |
| `job-search.js` | `job-cards.js` | `jobType`, `jobYears`, `showHiddenJobs` |
| `job-search.js` | `location-matching.js` | `normalizeLocation`, `requestedUSState`, `jobMatchesLocation` |
| `job-search.js` | `place-search.js` | `geoSearch` |
| `job-search.js` | `resume-library.js` | `resumeId`, `activeResume`, `jobResume` |
| `job-search.js` | `resume-matching.js` | `resumeTerms`, `saveLive`, `liveListings` |
| `job-search.js` | `search-relevance.js` | `parseJobSearch`, `jobExcluded`, `companyRelevance` |
| `place-search.js` | `app-core.js` | `searchBoards` |
| `place-search.js` | `geo-search.js` | `geoCore` |
| `profile-resumes.js` | `app-core.js` | `fillProfile`, `saveProfile` |
| `profile-resumes.js` | `resume-formats.js` | `readResumeFile`, `trimResumeText` |
| `profile-resumes.js` | `resume-library.js` | `storeResumeFile`, `resumeId` |
| `resume-analysis.js` | `job-cards.js` | `jobYears` |
| `resume-analysis.js` | `job-search.js` | `jobMatchExplanation` |
| `resume-analysis.js` | `resume-library.js` | `resumeDisplayName`, `jobResume`, `openWithJobResume` |
| `resume-analysis.js` | `resume-matching.js` | `liveListings` |
| `resume-formats.js` | `docx-export.js` | `loadJSZip`, `wordParagraphText`, `readWordDocxText` |
| `resume-formats.js` | `resume-analysis.js` | `composedResume` |
| `resume-formats.js` | `resume-library.js` | `storeResumeFile`, `getResumeFile` |
| `resume-formats.js` | `tailoring-controls.js` | `jobloomSectionKey` |
| `resume-library.js` | `account-boot.js` | `LB_FILES_DB` |
| `resume-library.js` | `app-core.js` | `fillProfile`, `saveProfile`, `searchBoards` |
| `resume-library.js` | `profile-resumes.js` | `renderResumeInsights` |
| `resume-library.js` | `resume-formats.js` | `readResumeFile`, `trimResumeText` |
| `resume-matching.js` | `app-core.js` | `searchBoards`, `renderJobs`, `statusPill` |
| `resume-matching.js` | `location-matching.js` | `jobMatchesLocation` |
| `save-button.js` | `app-core.js` | `postingKey`, `trackedPosting` |
| `save-button.js` | `job-search.js` | `baseJob` |
| `save-button.js` | `resume-library.js` | `resumeId` |
| `tailor-studio.js` | `ai-tailoring.js` | `skillLabel`, `coreJobTitle`, `atsBoostSuggestions` |
| `tailor-studio.js` | `application-history.js` | `saveTailoredResume` |
| `tailor-studio.js` | `ats-score.js` | `atsTokStr`, `atsHas`, `atsJobProfile` |
| `tailor-studio.js` | `docx-export.js` | `joinWrappedLines` |
| `tailor-studio.js` | `job-details.js` | `makeDraft` |
| `tailor-studio.js` | `resume-analysis.js` | `composedResume`, `paintResumeDiff`, `renderTailoringSuggestions` |
| `tailor-studio.js` | `resume-library.js` | `resumeDisplayName`, `jobResume` |
| `tailor-studio.js` | `resume-matching.js` | `liveListings` |
| `tailor-studio.js` | `tailored-resume-editor.js` | `tailorSourceResumeId` |
| `tailored-resume-editor.js` | `app-core.js` | `openDetails` |
| `tailored-resume-editor.js` | `application-history.js` | `resumesForJob`, `saveTailoredResume` |
| `tailored-resume-editor.js` | `job-details.js` | `makeDraft`, `copyDraft` |
| `tailored-resume-editor.js` | `resume-analysis.js` | `tailorResume` |
| `tailored-resume-editor.js` | `resume-library.js` | `activeResume`, `jobResume` |
| `tailored-resume-editor.js` | `resume-matching.js` | `liveListings` |
| `tailoring-controls.js` | `resume-analysis.js` | `jobMatchTerms`, `tailoringSection`, `tailoringTerms` |
| `tailoring-controls.js` | `resume-matching.js` | `liveListings` |

</details>

To regenerate after code changes, rerun the same analysis: list each file's top-level functions and `window.*` values, then find which other files use those names.
