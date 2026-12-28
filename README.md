# Saudi Job Copilot

Personal job discovery and application-preparation MVP for Saudi Arabia, initially focused on Riyadh and frontend / React / Next.js roles.

## Included

- Premium responsive dashboard with real empty states (no invented live jobs)
- Supabase PostgreSQL schema with row-level security
- Email/password sign-in and registration using Supabase Auth
- Private PDF/DOCX resume upload, replacement, download via short-lived signed URL, and deletion
- Resume file-size and file-signature checks (5 MB maximum)
- Greenhouse, Lever and Ashby public job-board connectors
- Secure server-only scheduled sync endpoint protected by `JOB_SYNC_SECRET`
- Job deduplication by source + external job ID
- Job search API and dashboard search/filtering
- Persistent application tracker with stage updates, notes and duplicate-save protection
- Job match scoring heuristic for frontend stack relevance and Saudi location
- Optional Claude-powered job-fit analysis for signed-in users, with strengths, gaps, and suggested next steps
- Application workflow designed for human review before submission

## Not included yet

- No LinkedIn scraping or unauthorized browser automation
- No fabricated job listings
- No automatic application submission in this starter. A connector must be explicitly supported, reviewed, and approved before submission is enabled.
- No AI-generated resume tailoring until you configure an AI provider and add prompt/output validation.

## Setup

1. Install Node.js 20+ and a package manager.
2. Create a Supabase project.
3. In Supabase SQL Editor, run `supabase/schema.sql` once.
4. Run every SQL file in `supabase/migrations/` in filename order in the Supabase SQL Editor.
5. Copy `.env.example` to `.env.local` and fill in Supabase URL, anon key, service role key, and a strong sync secret. To enable Claude analysis, add your Anthropic Console API key as `ANTHROPIC_API_KEY` (server-side only); `ANTHROPIC_MODEL` is optional. A Claude chat subscription does not automatically include API usage or billing.
6. In Supabase Authentication settings, configure the local site URL (usually `http://localhost:3000`) and production URL. Add `http://localhost:3000/auth/callback` and your production `/auth/callback` URL to the allowed redirect URLs. If email confirmation is enabled, confirm the account before signing in.
7. Install dependencies and start the app:

   ```bash
   npm install
   npm run dev
   ```

8. Open `http://localhost:3000`. Select **Create account** in the career profile section, register, sign in, and upload your resume.

Valid Supabase settings are required for the authenticated dashboard and database-backed features. Do not commit `.env.local`.

## Configure job sources

Set `GREENHOUSE_BOARD_TOKENS`, `LEVER_SITE_NAMES` and/or `ASHBY_JOB_BOARD_NAMES` to identifiers for company boards that you are authorized to query. Separate identifiers with commas. Use official public job board endpoints; respect each source's terms and rate limits.

- Greenhouse: `https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true`
- Lever: `https://api.lever.co/v0/postings/{site}?mode=json`

A sync is triggered by:

```bash
curl -X POST http://localhost:3000/api/jobs/sync \
  -H "Authorization: Bearer YOUR_JOB_SYNC_SECRET"
```

For production, the repository includes `.github/workflows/job-sync.yml`, which can call the endpoint every six hours. Configure the GitHub Actions repository secrets `JOB_COPILOT_APP_URL` and `JOB_SYNC_SECRET`, then use **Actions → Automated job collection → Run workflow** for a manual test. Follow `supabase/JOB_SYNC.md` for the complete setup. Syncs write jobs in batches of 100 and return per-source status. Never expose the sync secret to browser code. Scheduled runs require the deployed app to be reachable and the source identifiers to be configured on that app host.

## AI job-fit analysis

Signed-in users can request an on-demand Claude analysis from a job card. It evaluates the listing against the signed-in user’s saved technology stack, experience and role/location preferences (when available) and returns strengths, potential gaps, and a suggested next step. This initial version does **not** read the uploaded resume contents. Claude is called only when the user clicks the analysis button, and the API key stays on the server. Without `ANTHROPIC_API_KEY`, the endpoint returns a clear configuration error; normal keyword matching continues to work.

## API

- `GET /api/jobs?q=react&city=Riyadh&source=greenhouse`
- `GET /api/applications` — list the signed-in user’s tracked jobs
- `POST /api/applications` — save a job by `jobId` without overwriting its existing stage
- `PATCH /api/applications` — update stage and optional notes
- `POST /api/jobs/sync` with `Authorization: Bearer <JOB_SYNC_SECRET>`
- `GET /api/profile/resume` — authenticated resume metadata and a 60-second signed download URL
- `POST /api/profile/resume` — authenticated multipart upload using the `file` field
- `DELETE /api/profile/resume` — delete the authenticated user's saved resume

## Security notes

- The service role key is server-only and bypasses RLS. Do not prefix it with `NEXT_PUBLIC_`.
- Do not commit `.env.local`.
- Resume files are private. API routes validate the current user session and only operate on paths inside that user's storage folder.
- Before enabling any application automation, add an explicit per-application approval record, supported-platform policy checks, duplicate-submit protection, audit logs, and a final user confirmation for consequential actions.
- Confirm local labor eligibility and work authorization requirements yourself; the app must not infer eligibility from location alone.

## Application tracking and personalized analysis

Run all SQL migrations in chronological order after the base schema, including the Ashby source and profile technology stack migrations. Save imported jobs from the explorer, track them through review, submission, interview and other stages, and save private notes. Tracking is per authenticated user and duplicate saves preserve existing status. Apply on the employer site and update the status yourself; no external application or email is sent by this feature. On each listing, optional Claude analysis uses saved profile preferences and the listing text, not invented experience or the uploaded CV.

## Agent workspace (v2)

See [Agent setup and operational guide](docs/AGENT_SETUP.md) for the new private workflow, Gmail OAuth, resume extraction, runner, browser adapter, and limitations.

For the current adaptive browser and authorized monitoring workflow, see [Adaptive workflow](docs/ADAPTIVE_WORKFLOW.md).
