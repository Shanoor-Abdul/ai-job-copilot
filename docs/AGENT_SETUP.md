# Agent workspace setup

This version extends the original Next.js/Supabase project. It does not use a user's ChatGPT LinkedIn or Gmail session; each app user must authorize their own connection. No portal credentials are collected.

## 1. Local setup

Use Node.js 22.13+ (Node 24 recommended) and npm. From the project directory:

```sh
npm ci
cp .env.example .env.local
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env.local`.

For a new Supabase project, run `supabase/schema.sql` and then every migration in lexical order. For an existing project, apply only migrations not already applied, particularly `20261229_agent_workflow.sql`. It creates private per-user tables, service-role-only mutations and a due-run SQL lease function. It also clears previously mislabelled Greenhouse update dates. Do not rerun the original schema on an existing database.

Set:
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from Supabase.
- `SUPABASE_SERVICE_ROLE_KEY` (server-only).
- `JOB_SYNC_SECRET` (random strong secret shared with the scheduler).
- `APP_ORIGIN` exact app origin, e.g. http://localhost:3000.
- `ANTHROPIC_API_KEY` and optionally `ANTHROPIC_MODEL` if you want AI fit analysis.
- `GREENHOUSE_BOARD_TOKENS`, `LEVER_SITE_NAMES`, `ASHBY_JOB_BOARD_NAMES` for authorized public employer boards. Use board identifiers, not company display names.
- Gmail values below when ready.

Never commit secrets or browser profiles. Generate a sync secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Sign up, verify email if required, upload a PDF or DOCX, add your actual skills in Job Explorer, then open Agent workspace. Extract resume text, review it, remove private information, add only truthful candidate details and save. Extraction does not OCR image-only PDFs, and it may lose formatting. Save target job titles and geographic preferences, e.g. Saudi Arabia, UAE, Qatar, Remote. Choose review mode first.

## 2. Gmail OAuth

Create a Google Cloud project and enable the Gmail API. Configure an OAuth consent screen and a Web application OAuth client. For local development, use an authorized redirect URI:

`http://localhost:3000/api/agent/gmail/callback`

For deployment, use your exact HTTPS APP_ORIGIN and the same callback path. Add the Google account as a test user if the app is in testing. The app requests gmail.send and gmail.readonly for emailing and checking already-sent application threads and duplicates. Google's OAuth policies can require verification and additional security assessment, especially for public multi-user access; testing tokens may expire. Do not launch a public service before meeting those requirements.

Put client ID and secret in GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Generate an encryption key:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Set AGENT_ENCRYPTION_KEY to that value and keep it stable. Refresh tokens are AES-256-GCM encrypted with user ID as authenticated data, stored in a server-only table. Loss/change of the key requires users to reconnect. Click Connect Gmail in the dashboard to consent, or Disconnect to revoke.

First test with a legitimate controlled test recipient and a test CV. No real mail is sent during unit tests. A public CV request must be supplied and confirmed; the original description must contain its email. Automatic mode is opt-in, sends at most three attempts per run and matching, recent, verified imported posts (or explicit public CV requests reviewed for mandatory eligibility in the separately authorized discovery mode). The user confirmation is an attestation, not independent proof that the post was authentic or that they satisfy all requirements. Remote geographic eligibility and mandatory conditions must be manually checked. For review mode, preview each draft and confirm before sending. The latest private CV is attached. Global public board entries do not auto-send because they have no confirmed recruiter email.

The delivery lock suppresses repeated sends within the app, across same company/title even if recipients differ (may conservatively block a separate vacancy). Gmail Sent is queried by recipient and title before sending; different subjects or employer aliases may evade matching. Unclear delivery is not retried automatically. Inspect Gmail Sent and the database if an opportunity is stuck in sending/uncertain; there is deliberately no unsafe retry button. Comments are generated after confirmed Gmail delivery; manual posting is supported and an authorized comment adapter can execute a verified native mention. Browser applications may be prepared and, for individually approved jobs on configured forms, submitted with explicit permission and a fresh success indicator. Unknown outcomes are never automatically retried.

## 3. Schedule and reports

Two workflows:
- job-sync.yml calls /api/jobs/sync every 30 minutes to collect configured public boards.
- agent-tick.yml calls /api/agent/tick every 15 minutes. It claims one due user per tick using a database lease, runs the overlapping configured publication window (default 48h) and saves a report even if zero opportunities. Each user has an interval (default 5 hours). Schedule starts only when enabled. Manual run is available on the dashboard.

Set GitHub repository Actions secrets JOB_COPILOT_APP_URL and JOB_SYNC_SECRET. The hosted app must be reachable, running with the new database migration and configured keys. GitHub scheduled workflows may run late; for production use a durable worker or reliable scheduler that calls the authenticated endpoints frequently. The current worker handles one due user per tick, so it is not sized for large SaaS deployment. Run lease expiry is 10 minutes; request hosting must support the configured 300s agent route duration. For self-hosted Next.js, use `npm run build && npm start` and a cron runner. Never schedule the same external browser profile concurrently.

The run processes capped recent data (500 global jobs, 200 private recent opportunities, 3 AI attempts and 3 auto-email attempts, 10 most recent sent threads). Global data source freshness and errors appear in sync history. Jobs with no confirmed publication date are excluded from automatic matching, notably Greenhouse's update-only dates. Saved opportunities remain visible. A private feed is not exhaustively discoverable.

Manual endpoints:

```sh
curl -X POST http://localhost:3000/api/jobs/sync -H "Authorization: Bearer YOUR_JOB_SYNC_SECRET"
curl -X POST http://localhost:3000/api/agent/tick -H "Authorization: Bearer YOUR_JOB_SYNC_SECRET"
```

## 4. Browser workflow (authorized sites only)

The dashboard cloud-browser integration is now documented in [Cloud portal workflow](CLOUD_PORTALS.md). The local CLI below remains an optional fallback.

The optional Playwright worker supports isolated local persistent Chromium sessions, or an explicitly authorized dedicated remote CDP session supplied as AGENT_BROWSER_CDP_URL. It requires a person to complete account login and verification. The CLI itself does not provision cloud-vendor sessions; the hosted dashboard integration does so separately. The JSON configuration is site-specific and must be based on the portal's supported automation permissions and actual UI. LinkedIn, NaukriGulf, Indeed, Bayt, GulfTalent, Glassdoor now have manual cloud browser login tiles. There are no pre-certified unattended adapters for those portals; operator-approved configuration is required. Do not use generic selectors to circumvent portal restrictions or verification.

```sh
npx playwright install chromium
cp scripts/browser-config.example.json browser-config.local.json
npm run browser:agent -- login browser-config.local.json
npm run browser:agent -- collect browser-config.local.json
npm run browser:agent -- prepare browser-config.local.json
```

The example uses a placeholder domain. Replace with an authorized site and selector config; set authorized=true only after obtaining that permission. Use a dedicated profile folder for each user; protect it and delete when no longer needed. Optionally set appOrigin to automatically import the first 100 exported records via an app session that the same user manually signed in to. For app sign-in, use a separate login config pointing loginUrl to the app URL and the same profile folder; do not share profiles among users. Otherwise upload browser-jobs.json in Agent workspace. The worker does not invent publication timestamps: it uses the configured time element's datetime attribute or null. Browser exports never confirm recruiter emails or automatically submit forms. The prepare command fills only explicitly configured answers and local resume file; review and submit yourself. A private portal token or cookie is never passed to an LLM.

## 5. Testing checklist

```sh
npm test
npm run typecheck
npm run lint
npm run build
```

- Unit tests cover canonical URLs, strict publication age, matching, verified email constraints, conservative duplicate key and truthful draft/comment.
- Apply SQL migrations in a staging project, create two users, ensure each sees only their own agent records.
- Upload a sample PDF/DOCX. Extract facts; check unknown details and edit before saving.
- Import a fresh test job, duplicate URL, and outdated job. Confirm duplicate suppression and age filter after running.
- Test OAuth callback and sending only to a controlled mailbox; verify attachment and one send receipt. Attempt duplicate and verify blocked. Reply from that mailbox and run again to verify reply count.
- For automatic mode, first run discovery and review. Enable only after verifying the test opportunity and settings.
- Verify actual portal-specific integration in a permitted test environment before deploying it. CAPTCHA/login expiry must halt runs, not bypass them.

This release uses a lightweight Next.js workflow orchestrator and PostgreSQL leases rather than separate Express, Redis/BullMQ or LangGraph services. No third-party account keys or live browser sessions are included.

### Troubleshooting local connections
- Set the keys in `.env.local` (not only `.env.example`) and restart Next.js after edits. Never commit actual secrets. Gmail in ChatGPT is separate from the application's OAuth connection. For local development create a Google OAuth web client in a project with Gmail API enabled, add your account as a test user if applicable, and register the exact redirect URI `http://localhost:3000/api/agent/gmail/callback`. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_ORIGIN and a stable 32-byte base64 AGENT_ENCRYPTION_KEY. Do not rotate the encryption key without reconnecting stored tokens.
- Browserbase requires BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID, an account/project supporting persistent keep-alive sessions, and the cloud/adaptive SQL migrations. The dashboard lists missing keys and migration errors. Portal login and live access may still be blocked by the provider or portal; use the approved manual live view, not evasion.
- For resume text, first upload your PDF/DOCX under My profile. The extraction endpoint now distinguishes missing profile, missing resume, invalid legacy path, storage download failure and unreadable text. Re-upload an invalid legacy file without loosening private storage policies. Alternatively use the file picker in Agent workspace to extract directly; that does not save an attachment. Review and save the extracted facts separately.
- A browser running on another machine cannot reach your laptop's localhost. Use your local dashboard for testing, or a separately secured staging deployment for remote testing.
