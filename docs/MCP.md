# The Looney Bin MCP server

The Looney Bin has a [Model Context Protocol](https://modelcontextprotocol.io) server, so AI apps such as Claude and Meta Muse can work with your job search: search jobs, explain match scores, keep your application tracker up to date, and draft tailored resumes.

**Server address:** `https://the-looney-bin.pages.dev/mcp`

## Connecting

### Claude

1. In Claude, add a custom connector with the server address above. On Pro or Max plans, go to the connectors page, choose **Add**, then **Add custom connector**. On Team and Enterprise plans, an owner adds it under Organization settings › Connectors.
2. Claude opens The Looney Bin. Sign in if asked, then choose what Claude may do and press **Allow**.

### Meta Muse

Muse has no setting to add an MCP server; you ask it in a chat:

> Build a custom connector to The Looney Bin. It's a remote MCP server over streamable HTTP at https://the-looney-bin.pages.dev/mcp that uses OAuth sign-in.

Muse then opens The Looney Bin for you to sign in and press **Allow**. Muse connects from Meta's servers. Meta doesn't review custom connectors, so you're trusting The Looney Bin directly.

### Other apps

Any MCP app that supports remote servers over Streamable HTTP with OAuth works the same way. The app discovers the sign-in setup itself from `/.well-known/oauth-protected-resource`, so there is no client ID or key to copy.

## What it can do

| Tool | Access | What it does |
|---|---|---|
| `get_profile` | Read | Target roles, location, salary target and default resume |
| `list_resumes` | Read | Your original resumes, and optionally the versions tailored for jobs |
| `get_resume` | Read | One resume's full text |
| `search_jobs` | Read | Searches current U.S. postings (Dice, Remotive, Jobicy, Remote OK, Himalayas, Working Nomads, and any boards the site has API keys for) for comma-separated roles. Filters: location, remote, hybrid or on-site, and posted within 10 hours to 30 days. Results are ranked with direct title matches first, then related and broader roles, then by match % |
| `match_job` | Read | Match % for each resume against a saved job, a link, or pasted text, explained by skills, keywords, title, years of experience, education and format, each with its weight |
| `list_jobs`, `get_job` | Read | Your tracker: status, match %, the resume used, follow-ups, tailored versions |
| `list_alert_matches` | Read | Jobs your job alerts sent you recently |
| `save_job` | Changes | Adds a posting to your tracker, reading its details from the link |
| `update_job` | Changes | Changes a job's status or follow-up date |
| `mark_applied` | Changes | Marks a job Applied and records exactly which resume was sent |
| `save_tailored_resume` | Changes | Saves a version of a resume tailored to one job, kept with that job. You review it side by side with the original in the Tailor studio and download it there |

Match scores use the same scoring code as the app. `functions/_lib/match-core.generated.js` is built from `js/ats-score.js` and its helpers by `scripts/build-match-core.mjs`. The **Checks** workflow fails if that file is out of date.

## Rules the server enforces

- **No invented experience.** `save_tailored_resume` refuses a tailored resume that adds skills or numbers the original doesn't contain, unless you confirmed each one is true (the app asks you, then passes them in `user_confirmed_additions`).
- **No applications are submitted.** The server only manages your Looney Bin data. `mark_applied` records an application you made yourself.
- **Nothing is deleted** through the server.
- LinkedIn, Indeed, ZipRecruiter and Glassdoor aren't searched or scraped.

## Security

- **Sign-in:** OAuth 2.1 with PKCE (S256 only). Apps register themselves (RFC 7591) or use a client metadata document as their client ID.
- **Consent:** you choose **Read** or **Read + Make changes** on The Looney Bin's own consent page, which can't be framed and accepts only its own form (same origin plus a one-time form token tied to your session).
- **Return addresses:** an app's return address must exactly match what it registered (https, or http to localhost for desktop apps). A wrong address is shown as an error and is never redirected to.
- **Tokens:**
  - Access tokens last 1 hour.
  - Refresh tokens last 60 days and are replaced on every use. Reusing an old refresh token ends the whole connection.
  - Sign-in codes are single-use and expire in 10 minutes.
  - Only hashes of tokens, codes and client secrets are stored.
- **Scope of access:** each connection can reach only your own data. Admins can't see other people's resumes or jobs, through the app or the server.
- **Removing access:**
  - Remove a connection under Account settings › Connected apps.
  - Changing your password ends all connections.
  - Deleting your account deletes them.
  - A suspended account's tokens stop working.
- **Rate limits:**
  - 60 tool calls a minute per person, and 8 job searches a minute.
  - Registration is limited to 20 an hour per network address, and token requests to 60 per 10 minutes.

## Endpoints

| Path | Purpose |
|---|---|
| `POST /mcp` | MCP (JSON-RPC over Streamable HTTP, JSON responses) |
| `GET /.well-known/oauth-protected-resource` | Resource metadata (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `POST /oauth/register` | Dynamic client registration (RFC 7591) |
| `GET/POST /oauth/authorize` | Sign-in and consent |
| `POST /oauth/token` | Authorization code and refresh token exchange |
| `POST /oauth/revoke` | Token revocation (RFC 7009) |
| `GET/DELETE /api/connections` | Your connected apps (used by Account settings) |
