# Adaptive job application workflow

The Agent workspace is the primary dashboard experience. This release extends the existing scheduler, Gmail integration, isolated cloud-browser sessions, persistent opportunity tracking, permissions and application history.

## Setup
1. Follow [Agent setup](AGENT_SETUP.md) and [Cloud portals](CLOUD_PORTALS.md). Apply migrations in order, including `20261231_adaptive_workflow.sql` after `20261230_cloud_portal_workflow.sql`.
2. Configure a staging Supabase project, Gmail OAuth, APP_ORIGIN, AGENT_ENCRYPTION_KEY and Browserbase project in server-only environment variables. Use the existing scheduled worker. Choose the desired interval and overlapping lookback in Settings (48h by default).
3. Upload the resume and confirm applicant profile details. Start in review mode. Grant only relevant permissions.

## LinkedIn and NaukriGulf monitoring
- Enable job-alert monitoring and choose the portals. Connect Gmail, configure job alerts in each portal, and enable scheduling. The worker discovers direct job links in qualifying alert emails. Receipt time is stored separately from publication time. Employer and posting date must be verified before automatic matching/application. This does not read the entire personal feed or guarantee every vacancy.
- For live feed/hiring post/job monitoring, use an explicitly authorized portal API or adapter. Login alone does not grant permission for scraping. LinkedIn restricts unauthorized automation; NaukriGulf requires permission for automated access. No built-in unauthorized scraper, challenge circumvention, or commercial portal credentials are included.
- For an approved structured feed set AUTHORIZED_JOB_FEEDS_JSON to an array of configurations. Example (placeholder only):
  ```json
  [{"portal":"LinkedIn","channel":"hiring_posts","userId":"00000000-0000-4000-8000-000000000000","url":"https://approved-provider.example/feed","tokenEnv":"APPROVED_FEED_TOKEN","permissionNote":"Documented permission for this specific user and feed.","publicCvRequests":false}]
  ```
  Set the specified token in server secrets. Supported channels: personal_feed, hiring_posts, jobs. API must return JSON with items and has_more. Each item includes external_id, source_url, title, company, location, description, published_at (ISO timestamp or null), optional recruiter_name, post_urn and author_urn. Source links must belong to the selected portal. A bounded run handles at most 200 records; excess is reported partial. Only enable publicCvRequests if the operator has verified that the feed exposes public, explicit CV requests.
- Source status, timestamps, duplicates, errors, and job/action history are recorded. An uncovered source is not counted as successfully checked.

## Native LinkedIn recruiter mention
Use the approved LinkedIn Comments API, not browser click automation. Create an app authorized for the required member feed scopes, configure LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, LINKEDIN_API_VERSION (currently supported YYYYMM), and register APP_ORIGIN + /api/agent/linkedin/callback as its redirect URI. Connect using the dashboard. Required scopes: openid, profile, r_member_social_feed, w_member_social_feed; availability is subject to LinkedIn product approval. Verify the source post and actual member author, then enable comment permission. The worker can comment only after confirmed email delivery, on a qualifying post, with the native mention attribute and confirmed API response. Missing/expired scopes or uncertain result stop the action. Disconnect locally deletes the token; revoke the app on LinkedIn for provider-side revocation.

## Adaptive career pages
- From an opportunity, approve a specific public HTTPS application URL on an employer's permitted career website. Confirm applicant details and allow adaptive preparation. The worker opens an isolated cloud browser, examines semantic labels/HTML metadata, fills recognized verified fields, and uploads the private resume. It can follow one unique same-origin Apply link; cross-origin destinations need separate approval.
- Review the live browser and resolve unknown or ambiguous inputs, screening questions, consent, login, CAPTCHA, multi-page or unsupported forms yourself. The app does not fabricate information or accept declarations on the user's behalf.
- The Submit action is available for an individually approved form with one unambiguous submit control and known fields. A fresh confirmation is required to mark it submitted. An uncertain outcome is recorded and never silently retried. Finish the browser session afterward. No universal website compatibility is claimed: this semantic DOM assistant is not an unrestricted visual agent.

## Test before enabling automatic actions
Run npm test, npm run typecheck, npm run lint, npm run build. Tests include a real Chromium HTML form fixture when Chromium is installed (override PLAYWRIGHT_CHROMIUM_EXECUTABLE if needed). Use staging with two users, a permitted employer test form, and approved API credentials before enabling live actions. Validate login isolation, expiry, real alert ingestion, native mention receipts, browser review and confirmation, duplicate reservations, and scheduler reports. No live external submission is required for local tests.
