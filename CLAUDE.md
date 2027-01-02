## Project Context
- This is a Next.js + Supabase + TypeScript fantasy movies app (Fantasy Reel) deployed on Vercel.
- Frontend project on Vercel is named `fantasy-reel-frontend` (not `fantasy-reel`).
- Design system conventions exist — check existing components before creating new patterns.

# Fantasy Movies App

Developer context for the Fantasy Movies web application - a fantasy league platform for movies.

---

## Development Workflow

**IMPORTANT: After completing each implementation step, follow this order:**

1. Run the `code-simplifier:code-simplifier` agent on the recently modified code
2. The agent will review and refactor for clarity, consistency, and reduced duplication
3. **Then** run UI/e2e verification (browser automation) on the simplified code
4. Commit the changes

This order ensures verification is performed on the final state of the code, not on code that will be modified by the simplifier.

**Planning:** During plan mode, evaluate whether the task benefits from agent team parallelization (see [Agent Teams](#agent-teams) below). Propose a topography in the plan file when criteria are met.

**UI/Frontend Changes:**

When implementing any UI changes, new components, or frontend features, **always invoke the `frontend-design` skill first** using `/frontend-design` or the Skill tool. This skill ensures:
- Consistent application of the Cinematic Dark design system
- High-quality, distinctive UI that avoids generic "AI slop" aesthetics
- Proper use of design tokens, component classes, and animations
- Production-grade, polished implementation

**Verifying Frontend Changes:**

After implementing frontend code and running the code-simplifier, verify the changes work correctly:

1. **Restart the dev server** - Always stop and restart the dev server before testing to ensure the latest code is running:
   ```bash
   # Kill any running dev server, then restart
   npm run dev
   ```

2. **Log in with a seeded test user** - Use one of the pre-seeded test accounts from `supabase/seed.sql`:
   | Email | Password | Display Name |
   |-------|----------|--------------|
   | `alice@fantasyreel.test` | `testpass123!` | Alice Spielberg |
   | `bob@fantasyreel.test` | `testpass123!` | Bob Nolan |
   | `carol@fantasyreel.test` | `testpass123!` | Carol Coppola |
   | `dave@fantasyreel.test` | `testpass123!` | Dave Kubrick |

   **Note:** If users don't exist, run `npx supabase db reset` to re-seed the database.

3. **Use browser automation to test** - Use the `mcp__claude-in-chrome__*` tools to:
   - Navigate to the relevant page
   - Interact with the new UI elements
   - Verify the expected behavior occurs
   - Check for console errors using `mcp__claude-in-chrome__read_console_messages`

**Example verification flow:**
```
1. Run code-simplifier on modified files
2. Restart dev server: npm run dev
3. Navigate to http://localhost:3000/login
4. Log in as alice@fantasyreel.test / testpass123!
5. Navigate to the page with your changes
6. Interact with the new feature
7. Verify expected behavior and no console errors
8. Commit the changes
```

---

## Agent Teams

### Concepts

**Agent:** A focused Claude Code session (spawned via the Task tool) assigned a specific role and subset of work. Agents run in parallel on different subsystems while sharing a common plan file with handoff contracts.

**Agent Roles:**
- `lead` — Coordinates the team, merges work from other agents, owns all commits and final sign-off
- `backend-dev` / `frontend-dev` — General-purpose implementers scoped to a subsystem
- `fn-dev-a` / `fn-dev-b` — Edge Function implementers for parallel backend work
- `qe-assessor` / `verifier` — Test analysis and verification specialists
- `reviewer` — Code review and quality checks
- `explorer` / `architect` / `implementer` — Investigation → design → build pipeline for unfamiliar code
- `unit-tester` / `e2e-tester` — Test coverage specialists for Deno and Playwright respectively

**Coordination:** Agents work in separate contexts but share a task list and plan file. The lead spawns agents, assigns tasks, and merges their output. Handoff contracts (types, schemas, function signatures) are defined upfront so agents can work independently.

### When to Use a Team

- **Use a team when:** task touches 2+ independent subsystems (e.g. migration + Edge Function + frontend), modifies 6+ files across those subsystems, or has parallelizable chunks. Example: adding a new feature that needs a DB migration, an Edge Function, and a UI page — three agents can work simultaneously.
- **Skip teams when:** single-file fix, purely sequential dependency chain, exploration-only task, or changes are confined to one subsystem with <3 files. Example: fixing a bug in one Edge Function or tweaking a single component.

### Topographies

| Topography | When | Agents |
|---|---|---|
| Full-Stack Feature | migration + Edge Function + frontend | lead + backend-dev + frontend-dev + reviewer |
| UI Refactor + QE | layout/nav changes that may break E2E selectors | lead + qe-assessor + verifier |
| Backend Batch | 3+ related Edge Functions sharing utils | lead + fn-dev-a + fn-dev-b |
| Explore → Plan → Implement | unfamiliar code, bug investigation, unclear scope | explorer + architect + implementer |
| Test Hardening | adding test coverage across Deno + Playwright | lead + unit-tester + e2e-tester |

### Coordination Rules

1. Implementation CAN be parallelized across agents touching different subsystems
2. Code-simplifier runs AFTER all agents finish, before testing
3. Deno tests SHOULD run AFTER code-simplifier to catch any inadvertent logic changes. If tests fail after simplification, the simplifier's changes must be reviewed before proceeding.
4. Browser verification runs AFTER code-simplifier
5. Lead always owns commits

### Handoff Contracts

When splitting work across agents, define these in the plan file before agents start:
- Edge Function request/response shapes (TypeScript types)
- DB table/column names from migrations
- Component prop interfaces
- Shared utility function signatures

### Plan File Template

```
## Agent Team Strategy
**Topography:** [name from table above]

| Agent | Subagent Type | Owns |
|---|---|---|
| lead | — | coordination, commits |
| backend-dev | general-purpose | migration, Edge Function |
| frontend-dev | general-purpose | page component, hooks |

### Phases
1. **Parallel build** — backend-dev + frontend-dev work simultaneously
2. **Integration** — lead merges, resolves conflicts
3. **Simplify** — code-simplifier on all modified files
4. **Verify** — browser automation on simplified code

### Handoff Contracts
- `POST /functions/v1/my-function` → `{ field: type }` → `{ field: type }`
- `my_table.new_column` (text, not null)
- `<MyComponent prop1: string, prop2: number />`
```

---

## Quick Start

```bash
# Install dependencies
npm install

# Start local Supabase (Docker required)
npx supabase start

# Start frontend dev server
npm run dev

# Run Edge Function tests
npm run test:functions

# Build for production
npm run build
```

---

## E2E Testing
- When fixing E2E tests, always start with infrastructure-level analysis (auth flow, DB setup, parallelization) before fixing individual test assertions.
- Test selectors must account for mobile-hidden elements — prefer data-testid attributes over CSS/nav selectors.
- After modifying test files, run the full test suite (not just individual tests) to catch parallelization and shared-state issues.
- Always copy `.env.local` when creating worktrees for test environments.

---

## Git & Commits
- Before committing, ALWAYS run `git status` and `git diff --stat` to confirm ALL changed files are staged — do not assume only the files you edited are the relevant ones.
- Never use `--no-verify-jwt` or similar security-bypassing flags in production deployments without explicit user approval.

### Stacked pull requests

When one change builds on another, or must merge after it, open them as a [GitHub stack](https://docs.github.com/en/pull-requests/reference/stacked-pull-requests) (public preview) instead of separate PRs against `main` with a merge order in the description. Unrelated changes stay separate PRs against `main`. Don't split a change that only works or deploys as a whole.

- **Layers:** one branch and one PR per step, each based on the branch below it; the bottom one is based on `main`. Order them so `main` works after each merge (usually migration and Edge Functions, then web, then iOS or the bot), because every merge to `main` deploys.
- **Create:** open the PRs bottom first, with each `base` set to the branch below. That alone is not a stack, so then register them, bottom to top:
  ```bash
  echo '{"pull_requests":[101,102]}' | gh api -X POST repos/4upz/fantasy-reel/stacks --input -
  # Later, add a PR on top of stack number 7
  echo '{"pull_requests":[103]}' | gh api -X POST repos/4upz/fantasy-reel/stacks/7/add --input -
  ```
  `gh stack submit` (the `github/gh-stack` extension) or **Create stack** on github.com does the same. Cloud sessions use the API.
- **Checks:** in a registered stack, workflows filtered to `branches: [main]` run on every PR. If a PR above the bottom has no E2E run, check that the stack was registered (`gh api repos/4upz/fantasy-reel/pulls/<n> --jq .stack`).
- **Changing a lower PR:** commit on its own branch, then rebase each branch above it in order and push with `--force-with-lease`, or use **Rebase stack** on github.com. Never merge `main` or a lower branch into a layer: a stack needs linear history. The `ios-screenshots` label pushes a commit to its branch, so rebase the layers above it afterwards.
- **Migrations:** timestamps must rise from the bottom of the stack to the top, and all sort after the newest one on `main`. If another PR lands a migration first, renumber every migration in the stack that no longer sorts after it, in its own layer, lowest first (see [Deploying Edge Functions](#deploying-edge-functions-to-production)).
- **Merging:** bottom up. Merging a PR also merges every open PR below it, and GitHub rebases and retargets the ones above. All three merge methods work.

---

## Debugging Approach
- When diagnosing bugs, form 2-3 hypotheses and validate each against the code BEFORE implementing a fix. Do not implement the first hypothesis without evidence.
- If a fix doesn't resolve the issue after implementation, step back and re-examine assumptions rather than iterating on the same approach.
- For Supabase/PostgREST issues, always check: FK relationships, RLS policies, config.toml entries, and migration status.

---

## Supabase & Deployment
- Auth tokens use cookies (not localStorage) in this project — do not assume localStorage-based auth flows.
- When deploying Edge Functions, verify: function is deployed, config.toml has the entry, and all migrations are applied.
- Environment variables: use NEXT_PUBLIC_SITE_URL for client-side, SITE_URL for server-side. Clarify with user before introducing new env vars like APP_URL.

## Feature Flags

Operator switches live in the `feature_flags` table (`key`, `enabled`, `config` JSONB, `description`). **Edit them in Supabase Studio → Table Editor → `feature_flags`** — toggle `enabled`, edit `config` inline. No deploy; Edge Functions memoize reads for 60 s (`getFlag` in `_shared/feature-flags.ts`). The table is **service-role only**: the frontend never reads flags, so anything user-visible must be gated inside an Edge Function. Pass a real `SupabaseClient` through `asFlagClient(client)` (same module) — it exists to sidestep a TS2589 error and is the only sanctioned cast. A missing row or read error is `disabled`. Series-scoped flags use `flagAllowsSeries(flag, seriesId)`: on only when `enabled` and `config.series_ids` is absent or lists the league's `leagues.series_id` (series, not league, so the gate survives season rollover; a malformed list fails closed). Current flags:

| Key | Gates | Config |
|---|---|---|
| `projections_ingestion` | `ingest-film-corpus` spending MDBList quota (the `mdblist:projections` budget slice) — **off by default; enable in Studio after the first supervised run**, the cron is a no-op while off. Also gates `fit-projection-model` (no quota, but nothing to fit until the corpus fills) | `mdblist_daily_budget` (460), `per_run_cap` (160) |
| `projections_display` | Projected scores (Beta), served only through `get-movie-projections`, and the auto-draft Projected mode. **On for every league since Jan 1 2027** (`series_ids` omitted); turning it off hides projections on web, iOS and the Discord bot within about a minute | `series_ids` (optional allowlist; League of Culture alone was the Beta list) |
| `auto_draft` | Auto-draft: the bot, its switches and wishlist ranking. **Off by default.** Turning it off mid-draft stops the bot within about a minute and hides every control; saved switches and rankings stay, so turning it back on resumes them. Players with a switch on in an open draft are notified both times | `series_ids` (optional allowlist) |
| `draft_live_activity` | Draft Live Activities on iPhone (`_shared/draft-live-activity.ts`): push-to-start at draft start and on your turn, updates on every pick, end at activation. **Off by default.** Turning it off ends every running draft Live Activity within about a minute and starts none | `series_ids` (optional allowlist) |

Every new flag gets a `description` row that tells the operator what turning it off does.

---

## Observability Conventions

Tier 1 of `docs/OBSERVABILITY-AUDIT.md` is implemented. Use these primitives — do not add ad-hoc `console.*` logging or raw `fetch` calls in Edge Functions:

- **Structured logs:** `createLogger('<function-name>')` from `_shared/logger.ts` — one JSON line per event with `level`, `fn`, `request_id`, `msg`, plus fields. Serialize caught errors with `serializeError(err)` (includes Postgrest `code`/`details`/`hint`).
- **Request IDs:** every response carries `X-Request-Id`; 5xx bodies include `request_id`. Set automatically via `handleCorsPreflightRequest` → `setRequestContext`. An inbound `x-request-id` header is honored (for future frontend correlation).
- **Outer catches:** end every function's outer catch with `return internalErrorResponse(error, log)` (logs + Sentry + opaque 500). Sentry in Edge Functions activates only when the `SENTRY_DSN` secret is set.
- **Outbound HTTP:** use `fetchWithTimeout` / `fetchWithRetry` from `_shared/http.ts` — never bare `fetch`. Retries are for idempotent GETs only.
- **Cron functions:** record outcomes with `startJobRun(name)` → `run.finish(client, { processed, failed, errors, metadata })` (or `run.fail` in the catch) into the `job_runs` table, and include `job_status` in the response JSON. `proxyCronRequest` turns non-`ok` job_status into HTTP 500 so Vercel's cron dashboard shows degraded runs. All scheduled jobs (including process-trades) run via Vercel Cron → `/api/cron/*` — do not add pg_cron jobs.
- **Email sends:** log every delivery outcome through `logNotificationDelivery` (`_shared/notification-log.ts`, service-role client required) with a stable snake_case `notification_type`. Query the `failed_notifications` view for failures.
- **Push notifications (iOS, O-01):** every `notifications` insert queues one `push_outbox` row per registered device (`enqueue_push_for_notification` trigger), unless the person turned that category off in `push_preferences` (no row = all on; `push_category()` maps types to the six switches and must match `PushCategory` in the iOS package). `send-push-notifications` (Vercel Cron, every minute) leases rows through `claim_push_notifications`, sends to APNs with token auth and records outcomes with `finish_push_notifications` inside a 40 s run deadline (pushes not started in time go back `unsent`, attempt refunded); a dead token deletes its device. A push not sent within 3 hours expires (late is worse than never); `purge_expired_data()` marks such rows expired before purging settled ones, so it never deletes a pending push. Urgency is `interruptionLevel()` in `_shared/push-notifications.ts`. Needs the `APNS_KEY_P8` / `APNS_KEY_ID` / `APNS_TEAM_ID` secrets and is a no-op without them. A new notification type gets a category in `push_category()` and the iOS `PushCategory.category(for:)`, or it is never pushed. `push_devices` and `push_outbox` are service-role only; the app registers through `register_push_device` / `unregister_push_device`.
- **Draft Live Activities (iOS):** `_shared/draft-live-activity.ts` is state-based: `syncDraftLiveActivities(client, leagueId)` computes each player's `DraftActivityAttributes.ContentState` (`draftActivityStates`, pure, pinned with the iOS app to `_shared/fixtures/draft-live-activity.json`) and pushes only changes (`apns-push-type: liveactivity`; priority 5 for ordinary picks, 10 for up next / on the clock, starts and ends). Draft mutations call `startDraftLiveActivitySync` after commit, and the `sync-draft-live-activities` cron (Vercel Cron, every minute) syncs every drafting league as the backstop. A new way to change a draft needs no wiring beyond that cron, but should call `startDraftLiveActivitySync` to be immediate. Tokens are service-role only (`live_activity_start_tokens`, `live_activity_tokens`); the app registers through `register_live_activity_start_token` / `register_live_activity_token` / `unregister_live_activity_tokens`. Payload dates are Swift `Date` defaults (seconds since 2001, `swiftDate`).
- **Ops alerts:** `alertOps(title, fields)` from `_shared/ops-alerts.ts` posts to the private ops Discord channel (`OPS_DISCORD_WEBHOOK_URL` secret; no-op when unset). Fires automatically on non-ok job runs and webhook health threshold crossings — reserve manual calls for genuinely actionable conditions.
- **Frontend errors:** `@sentry/nextjs` is wired via `instrumentation.ts` / `instrumentation-client.ts`, active only when `NEXT_PUBLIC_SENTRY_DSN` / `SENTRY_DSN` are set. `app/error.tsx` and `app/global-error.tsx` are the error boundaries — keep them in sync with design-system changes.
- **TMDb cache telemetry:** every cache decision emits a `tmdb_cache.requests` Sentry counter metric (attributes `cache_status`, `cache_namespace` — bounded enums only, never raw keys) via `recordCacheOutcome` (`_shared/monitoring.ts`), and stale-serving threshold crossings raise one grouped Sentry error event for frequency alerting. No-ops without the `SENTRY_DSN` secret. Client-side latency comes free from the existing browser tracing (`http.client` spans on every `callEdgeFunction`).
- **Edge Function calls from the frontend:** always go through `callEdgeFunction` (`utils/supabase/functions.ts`) — never raw `fetch` to `/functions/v1/*`. It sends a client `x-request-id`, records duration/status Sentry breadcrumbs, and captures unexpected failures.
- **Product events:** `trackEvent(name, props)` from `utils/analytics.ts` (wraps Vercel Analytics). Fire only on success paths, ids-only props (no names/emails). Canonical event names are listed in that file's doc comment — reuse them, don't invent variants.
- **Rate limits:** per-user throttles go through `consumeRateLimit` / `rateLimitResponse` (`_shared/rate-limit.ts`, backed by the service-role-only `consume_rate_limit` RPC). Consume after validation, right before the costly step; it fails open if the counter can't be read. Invitation emails use it via `consumeInvitationEmailAllowance` (`_shared/invitations.ts`), and `join-league` limits join-code attempts per user. Per-function user throttles use `throttleUser(name, userId)` with limits in `USER_RATE_LIMITS` (TMDb lookups, user search, trades, bids); the service role (Discord bot) is exempt, and `authenticateCaller` gives the user id on the TMDb endpoints. Integration tests reset counters with `resetInviteRateLimits()` / `resetUserRateLimits()` / `resetJoinCodeRateLimits()`.
- **Data retention:** `purge_expired_data()` (service-role SQL, run daily by the `purge-expired-data` cron) is the one place retention windows live; `job_runs` and the TMDb cache keep their own purges in `sync-release-dates`. A new table holding personal data or growing without bound gets a window there; the privacy policy changes only if that window is longer than it already promises for that kind of data. Never purge rows something still reads: open invitations, undelivered outbox rows, or Discord dedupe rows of a season that can still post.
- **Optional email:** a non-essential email (today only the season recap) must go only to users `seasonRecapTokens()` (`_shared/email-preferences.ts`) returns, carry `listUnsubscribeHeaders()` and a footer unsubscribe link. Transactional emails (invites, bids, trades) don't.
- **Health:** `/api/health` probes Supabase reachability (200/503) for external uptime monitors — keep it dependency-light and unauthenticated.
- **MDBList budget:** any call to `api.mdblist.com` outside `update-scores` must first reserve through `reserve_external_api_calls` under a per-feature key of `external_api_budgets` — `reserveApiCalls(client, MDBLIST_PROJECTIONS_KEY, n, limit)` (`_shared/mdblist-budget.ts`) for projections; franchise history uses `mdblist:franchise-history`. User traffic must never spend projections quota. The free plan is 1,000/day: scoring (unreserved, first in line), 300 franchise history, the projections slice, and a reserve ingestion never touches.

---

## Privacy Policy and Terms

`apps/frontend/app/privacy/page.tsx` (served at `/privacy`) is the published privacy policy. **Keep it lean.** It says what kinds of personal data we collect, why, who receives it, and how long we keep it. It does not describe how each feature works, so most features never touch it. Before editing, check whether the current text already covers the change in general terms; if it does, leave the policy alone. When a change makes a claim untrue, fix it in the same PR, never as a follow-up:

- **Update only for a material gap:** a new *kind* of personal data (not a new column or screen for a kind already listed); a new third party, SDK, or outbound host that receives user data; new tracking (a new analytics destination, session-replay or masking changes in `utils/sentry.ts`, new cookies or browser storage used for tracking); personal data shown to a new audience (public pages, people outside the league, RLS that widens who can read it); keeping data longer than the policy says, or a new deletion path. New `trackEvent` names, push or email types, Live Activities, widgets, or new tables for data the policy already covers are not gaps.
- **Smallest general edit:** when there is a gap, widen an existing sentence by a few words (a category, a recipient, a window) rather than adding a paragraph or a feature section. No table names, function names, or feature walkthroughs. Data kept for less time than the policy promises needs no edit.
- **Say it in the PR:** a PR touching personal data, providers, tracking, sharing, or retention states in its description either "Privacy policy: still accurate" with one line on which sentence covers it, or the exact proposed edit.
- **Editing:** the text is a legal commitment. Propose new wording in the PR for the owner to approve, never promise behavior the code doesn't guarantee, and never promise more detail than needed (specific windows and lists become obligations). Update the page's `effectiveDate` and summarize the policy change in the PR description.
- **Claims tied to specific code:**
  - Session replay masking and media blocking come from `replayIntegration()` defaults in `utils/sentry.ts`; set those options explicitly before changing that call.
  - Wishlists are private by default (`profiles.wishlist_public` defaults to `false`).
  - Commissioners and trade participants can *currently* read recipient emails in trade notification records, through the `notification_log` SELECT policies for league owners and trade participants. Remove that sentence, and this note, in the PR that tightens those policies.
- **Terms of service:** `apps/frontend/app/terms/page.tsx` (`/terms`) follows the same rules when a change affects what the service offers or how it may be used (fees or prizes, native apps, new kinds of user content). People accept the Terms through `LegalNotice` (`app/components/legal/`), so keep it beside every way to create an account: under the Sign up button, which covers the whole sign-up page, and under the Google and Discord buttons on login.

---

## Design System: Cinematic Dark

The app uses **Cinematic Dark** with the warmth and personality of an independent cinema: a charcoal canvas, matte gold film-conversation mark, expressive headings, and clear gameplay information. [The typography guide](docs/brand/typography.md) is the canonical scale and role reference; [brand guidance](docs/brand/README.md) covers approved logos and icons.

For illustration and graphic work, follow the canonical [illustration guide](docs/brand/illustrations.md). It records the selected Storybook family, full and minimal detail levels, placement guidance, and concept examples. The concepts are references for requested work, not a screen rollout plan.

### Design Tokens (defined in `globals.css` via Tailwind v4 `@theme`)

**Colors:**
| Token | Value | Usage |
|-------|-------|-------|
| `background` | `#0f0f0f` | Page backgrounds |
| `surface` | `#1c1c1c` | Card backgrounds |
| `surface-hover` | `#262626` | Hover states |
| `elevated` | `#2a2a2a` | Raised elements, inputs |
| `gold` | `#c9a227` | Primary accent, CTAs, links |
| `gold-hover` | `#d4b23a` | Gold hover state |
| `crimson` | `#a8505c` | Danger fills (muted burgundy) behind white text |
| `crimson-hover` | `#96444f` | Crimson fill hover state |
| `crimson-text` | `#e07a86` | Crimson as text (danger labels, negative points); light theme `#9b3948` |
| `crimson-text-hover` | `#e5838e` | Crimson text hover state |
| `foreground` | `#e8e8e8` | Primary text |
| `foreground-secondary` | `#b8b0a4` | Secondary text (warm gray) |
| `foreground-muted` | `#9a9087` | De-emphasized text (4.5:1 on every surface); use secondary for meaningful small text on cards/inputs |
| `border` | `#2e2e2e` | Default borders |
| `border-hover` | `#404040` | Hover borders |
| `error` | `#e57373` | Error states (muted red) |

**Status Colors:**
- `status-setup` / `status-setup-bg` - Blue for setup phase
- `status-drafting` / `status-drafting-bg` - Yellow for drafting
- `status-active` / `status-active-bg` - Green for active
- `status-completed` / `status-completed-bg` - Gray for completed

**Feedback Colors:**
- `success` / `success-bg` - Green
- `error` / `error-bg` - Red
- `warning` / `warning-bg` - Orange
- `info` / `info-bg` - Blue

**Typography:**
- `font-display` - Bricolage Grotesque; prefer the role classes in `app/typography.css` for size, weight, spacing, and optical settings.
- `font-body` - DM Sans (body, controls, compact movie/team titles, metadata).
- `type-number`, `type-number-lg`, `type-numeric` - Bricolage with tabular lining digits, optical size 12, width 100. The bundled DM Sans has no `tnum` substitution.
- `font-mono` - system monospace for join codes and diagnostics.
- Both brand families load locally from `app/fonts/` through `next/font/local`; do not restore network font imports or a separate display family.

**Shadows:**
- `shadow-soft` - Subtle elevation
- `shadow-medium` - Card hover states
- `shadow-heavy` - Modals, dropdowns
- `shadow-glow-gold` - Gold glow effect for emphasis
- `shadow-glow-crimson` - Crimson glow for danger states

**Animations:**
- `animate-fade-in` - Fade in elements
- `animate-slide-up` - Slide up with fade
- `animate-glow-pulse` - Pulsing glow for "your turn" states

### Component Classes (defined in `@layer components`)

**Cards:**
```css
.card                 /* Base card: surface bg, border, rounded-lg, shadow */
.card-interactive     /* Add hover effects: lift, glow, border highlight */
```

**Buttons:**
```css
.btn                  /* Base: flex, padding, font-weight, rounded, transition */
.btn-primary          /* Gold bg, dark text - main CTAs */
.btn-secondary        /* Gold border/text, transparent bg */
.btn-danger           /* Crimson bg - destructive actions */
.btn-ghost            /* Transparent, muted text - cancel/dismiss */
```

**Form Inputs:**
```css
.input                /* Elevated bg, border, gold focus ring */
```

**Status Badges:**
```css
.badge                /* Base pill style */
.badge-setup          /* Blue */
.badge-drafting       /* Yellow */
.badge-active         /* Green */
.badge-completed      /* Gray */
```

**Alerts:**
```css
.alert                /* Base: padding, rounded, border */
.alert-error          /* Red theme */
.alert-success        /* Green theme */
.alert-warning        /* Orange theme */
.alert-info           /* Blue theme */
```

**Overlays:**
```css
.glass                /* Frosted glass effect for modals */
.modal-overlay        /* Dark backdrop with blur */
```

### Usage Guidelines

1. **Always use semantic color tokens** - Use `bg-surface` not `bg-[#1c1c1c]`
2. **Use component classes** - Use `.card` not manual `bg-surface border border-border rounded-lg`
3. **Choose typography by role** - Use `type-page`, `type-section`, `type-panel`, and other canonical roles. Dense movie/team headings use DM Sans `type-row-title` even when their semantic element is h1–h3. Keep functional metadata at least 12px, and meaningful small text on cards/inputs in `foreground-secondary`.
4. **Gold for interactive elements** - Links, buttons, focus states
5. **Animations for state changes** - Use `animate-fade-in` for appearing content
6. **"Your turn" glow** - Use `animate-glow-pulse` with `bg-success-bg border-success`
7. **Protect async actions from double-clicks** - Use `useAsyncAction` hook for API calls
8. **Keep it accessible** - The app is at zero axe/jsx-a11y violations; CI fails on new ones. Follow [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md): page `metadata.title`, one `<h1>` and `<main id="main-content">` per page, modals via `app/components/Modal.tsx` (never a `fixed inset-0` div), transient news via `announce()` (`utils/announce.ts`), no `aria-label` that hides visible content, nothing conveyed by color alone, and `text-crimson-text` (not `text-crimson`) for crimson text.

### Double-Click Protection: `useAsyncAction` Hook

**Location:** `apps/frontend/hooks/useAsyncAction.ts`

**Problem:** React's `useState` updates are batched and asynchronous. When a button triggers an API call with `disabled={isLoading}`, rapid double-clicks can both execute before the first `setIsLoading(true)` is reflected in the DOM. This causes race conditions like "It's not your turn to pick" errors.

**Solution:** The `useAsyncAction` hook uses a **ref** for synchronous, immediate protection combined with state for UI updates:

```typescript
import { useAsyncAction } from '@/hooks/useAsyncAction'

// Define the async action (must be wrapped in useCallback for stable reference)
const myAction = useCallback(async (arg1: string, arg2: number) => {
  const result = await apiCall(arg1, arg2)
  if (result.error) {
    throw new Error(result.error) // Hook stores error in `error` state
  }
  return result
}, [])

// Get the protected execute function and loading state
const { execute, isLoading, error, reset } = useAsyncAction(myAction)

// Use in JSX - second rapid click is silently ignored
<button onClick={() => execute('foo', 123)} disabled={isLoading}>
  {isLoading ? 'Saving...' : 'Save'}
</button>
{error && <p className="text-error">{error}</p>}
```

**When to use:**
- Any button that triggers an API call (draft picks, bids, trades, etc.)
- Form submissions
- Any action where duplicate requests would be harmful

**Hook returns:**
- `execute` - Protected function that silently ignores calls while already processing
- `isLoading` - Boolean for UI feedback (spinners, disabled state)
- `error` - Error message if the action threw/rejected
- `reset` - Clear the error state

**Components using this pattern:**
- `DraftBoard.tsx` - Draft picks
- `CounterpickRound.tsx` - Counterpick selections
- `PlaceBidModal.tsx` - Bid submissions
- `ProposeTradeModal.tsx` - Trade proposals
- `TradeOfferCard.tsx` - Trade actions (accept/reject/cancel/veto)
- `AcceptConfirmModal.tsx` - Trade acceptance confirmation

### File Structure

```
apps/frontend/app/
├── globals.css                    # @theme tokens, @layer base, @layer components
├── typography.css                 # Canonical type-* role implementation
├── fonts/                         # Local Bricolage Grotesque and DM Sans WOFF2
├── layout.tsx                     # next/font/local loading and metadata
├── components/                    # Shared components
│   ├── FormError.tsx              # Uses .alert-* classes
│   ├── LoadingSpinner.tsx         # Uses border-gold
│   ├── Avatar.tsx                 # User/team avatars
│   ├── navigation/                # SideNav (app nav) + ProfileMenu (account actions)
│   └── ...                        # 15+ shared components
├── hooks/                         # Shared hooks
│   ├── useAsyncAction.ts          # Double-click protection for async actions
│   ├── useInfiniteScroll.ts
│   ├── useNotifications.ts
│   └── useScrollPosition.ts
├── utils/                         # Utilities
│   ├── date.ts                    # Date formatting
│   ├── league.ts                  # League helpers
│   └── supabase/                  # Supabase clients
└── (authenticated)/league/[id]/
    ├── components/                # 22 league-specific components
    └── hooks/                     # useDraftMovies, useBidding
```

---

## 1. High-Level Architecture

**Direct Supabase + Edge Functions** — no separate backend service. Simple CRUD uses Supabase client directly (with RLS); complex operations (drafting, scoring, external APIs) use Edge Functions. Cron jobs run via Vercel Cron → Edge Function.

| Use Case | Approach |
|----------|----------|
| Auth, session management | Direct Supabase |
| List leagues, teams, standings | Direct Supabase |
| Real-time updates (draft board, leaderboard) | Supabase Realtime |
| Complex validation (draft picks, bids, trades) | Edge Function |
| External APIs (TMDb, MDBList) | Edge Function |
| Scheduled jobs (scoring, bid processing) | Vercel Cron → Edge Function |

---

## 2. Core Data Model

### Tables

- **User:** Managed by Supabase Auth (`auth.users`)
- **profiles:** id, user_id, display_name, avatar_url, discord_id, discord_username (extends auth.users)
- **league_series:** id, name, owner_id — the league's durable identity across years; **owns the name**
- **leagues:** id, name, owner_id, invite_only, draft config, status, series_id, season_year, season_end, completed_at, winner_team_ids, final_standings — **one season**, not a permanent league
- **league_participants:** id, league_id, user_id, role, status
- **league_bidding_config:** league_id, bidding_enabled, bidding_start_date, bidding_end_date, min_bid, max_bid
- **teams:** id, participant_id, name, avatar_url, faab_budget
- **movies:** id, tmdb_id, title, release_date, poster_url, status, imdb_id
- **draft_picks:** id, league_id, team_id, movie_id, pick_order, round, picked_at
- **pickup_bids:** id, league_id, team_id, movie_id, bid_amount, status, created_at, processed_at
- **trades:** id, league_id, proposer_team_id, recipient_team_id, status, proposed_at, resolved_at
- **trade_items:** id, trade_id, team_id, movie_id
- **reviews:** id, movie_id, source, score, fetched_at
- **team_scores:** id, team_id, total_points, last_updated
- **invitations:** id, league_id, invited_by, email, token, status, sent_at

### Key Relationships

`auth.users` → `profiles` (1:1) → `league_participants` (1:N) → `teams` (1:1 per league) → `draft_picks`/`pickup_bids`/`trades`/`team_scores`. Movies have reviews (1:N). Leagues have bidding config (1:1).

### Account deletion

Users delete their own account from Settings through the `delete-account` Edge
Function (typed confirmation + a sign-in within 15 minutes, read from the JWT
`amr` claim). The database work is the `on_auth_user_deleted` BEFORE DELETE
trigger on `auth.users` (`handle_auth_user_deletion()`), so dashboard deletes
and merge-accounts behave the same way:

- A live draft (`drafting`/`counterpicking`) blocks deletion
  (`account_deletion_blockers()`).
- Owned seasons pass to the longest-standing other member (active first, then
  `left`; never `kicked`), who gets a `league_ownership_transferred` notification
  unless the season is completed; a season with nobody to take it is deleted.
  Owned series follow their newest season's owner.
- `reject_writes_from_deleted_accounts` (BEFORE UPDATE on `profiles`/`teams`)
  stops the deleted person's still-valid access token from undoing the
  anonymizing in the hour before it expires.
- Setup seasons drop the person. Active and completed seasons keep the team
  and roster: the participant becomes `status = 'left'` (so an active season's
  `league_standings()` and its eventual `final_standings` no longer rank the
  team, like anyone who leaves mid-season), pending bids and open trade offers
  are cancelled, and the profile row stays as an anonymous "Former member".
  **`profiles.user_id` and `league_participants.user_id` may therefore point at
  a user that no longer exists** — neither references `auth.users` any more.
  Notifications to such ids are dropped by a trigger rather than failing the
  insert; email lookups already tolerate a missing auth user.
- `final_standings` names them "Former member", and `notification_log` rows and
  invitations addressed to their email are deleted (skipped when another
  account shares the email, which is merge-accounts' duplicate).
- `leagues.owner_id` / `league_series.owner_id` are `ON DELETE RESTRICT`: never
  make them cascade again.

### Series and Seasons

A `leagues` row is **one season**. `league_series` is the identity that spans
years — the name people mean when they say "my league". Season-scoped settings
(slots, budget, counterpick and trade config, draft dates) stay on `leagues`
and are copied forward on rollover; nothing else moved, so `team_holdings`, the
RLS helpers, and every write path are unchanged. Rosters belong to a season, not
to the series.

- `leagues(series_id, season_year)` is unique. `series_id` is filled by the
  `ensure_league_series` BEFORE INSERT trigger when absent, which also defaults
  `season_year` (current year) and `season_end` (31 Dec) — that is what keeps
  `create-league` working without knowing seasons exist.
- **`league_standings(p_league_id)`** is the only ranking. Competition ranks
  (1,2,2,4) with an `is_tied` flag; teams with no `team_scores` row count as 0.
  Champions, the Discord embed, emails and the standings page all read it, so
  they cannot disagree about who won.
- `series_seasons` (security_invoker view) lists a series' seasons — filter
  `series_id`, order `season_year DESC`. It inherits the `leagues` SELECT
  policy, so a member sees only the seasons they were part of.
- `is_series_member(series_id)` is the RLS helper for `league_series`
  (membership of *any* season grants read on the series).
- **`leagues.name` is a denormalized copy — `league_series.name` is the source
  of truth.** Renaming a league writes the series (`update-league`
  `update_info`), and the `sync_series_name_to_seasons` trigger pushes it down
  to every season; otherwise the 2026 season keeps the old name forever and the
  history list reads like two different leagues. Keep reading `leagues.name`
  wherever you already have a `league_id` — the copy exists precisely so
  embeds, emails and queries don't need a second join — but **never write it
  directly.**
- **UI terminology:** "League" = the series, "Season" = one `leagues` row. Year
  appears only as a season label ("2026 Season").

### Season completion

`_shared/league-completion.ts` `completeLeague()` is the single definition of
"the season is over", called by exactly two things: the commissioner's
`update-league` `complete_league` action and the `complete-seasons` cron. It
calls the service-role-only `complete_league_season` RPC. One transaction locks
the season, rescores, ranks via `league_standings`, cancels pending activity, and
records the result. A competing completion gets `not_active` and announces
nothing; a scoring or cleanup failure rolls back the entire completion. The
cron also rechecks `season_end` under the lock before closing a season.
Announcements (Discord final standings with 👑 for the previous
season's champion, in-app `season_completed`, the `season-final-standings`
email) run after the state change and never roll it back.

- `winner_team_ids` holds **every** team at rank 1 — ties are co-champions, not
  a tiebreak to be invented.
- **`final_standings` is the snapshot history reads** — the full table at
  completion, with `display_name` denormalized in. Do not recompute standings
  for a completed season: `league_standings()` reads live participants, so a
  champion who later leaves the league would vanish from their own history.
- **Completion freezes what was in flight.** Every pending pickup and
  counterpick bid goes to `cancelled` (uncharged — `lost` would falsely mean
  "outbid"), and every open trade offer (`proposed`/`countered`/`review`/
  `accepted`) goes to `expired` with `expired_reason = 'season_completed'`.
  Without this, the next `process-bids` / `process-trades` run would move
  rosters *after* the final standings were announced.
- Database guards keep `completed_at` / `winner_team_ids` / `final_standings`
  write-once, reject gameplay writes after completion, and preserve finished
  team totals during shared-movie score updates. There is no reopen path.
- `score_update_candidates` filters movies belonging only to completed seasons
  before the nightly score batch limit/count. Active counterpicks count even
  after their original holding is dropped; the view is service-role-only.
- `complete-seasons` (Vercel Cron, `0 9 * * *`) ends any active season past
  `season_end` and posts a 7-day heads-up, made idempotent by a
  `discord_notification_log` row with `movie_id IS NULL` (partial unique index
  `uq_discord_notification_log_no_movie`). The type is
  `season_end_reminder:<season_end>` — **the date is part of the key**, so a
  commissioner who moves `season_end` gets a fresh warning instead of having it
  swallowed by the one sent for the old date.
- **A season never drafted in time moves to the current year, in place.** The
  same cron calls `advance_unplayed_season()` for every `setup` / `drafting` /
  `counterpicking` season past `season_end`: same `leagues` row, people and
  settings; `season_year` and `season_end` become the current year's. A draft
  quiet for 30 days that has no picks, or has picks from before the new season,
  goes back to setup with its picks cleared; any other draft keeps its picks and
  continues. Players get a `season_started` notification. `start_draft` and
  `activate_drafted_league` make the same move, so a draft can't start or finish
  in a season that is already over. Season years in a series can therefore skip:
  find the next or previous season by order, never by `season_year ± 1`.
- `update-league` `update_season_config` edits `season_year` (setup only — it
  decides movie eligibility) and `season_end` (editable all season). A trade
  deadline may never fall after `season_end`; both handlers enforce it.

### Reading Rosters: the `team_holdings` View

A team's roster is physically split across `draft_picks` (drafted) and `pickups` (won at auction). **Never read the pair directly for display or aggregation** — use the `team_holdings` view, the single read surface for active rosters:

- Unions both tables, excludes dropped rows itself (no `dropped_at` column exposed — nothing to forget to filter).
- Denormalized: `team_name`, `counterpicked_by_name`, and the full movie column set are flat columns (movie status is `movie_status`). This is deliberate — PostgREST cannot resolve FK embeds through a UNION view.
- `security_invoker`: base-table RLS applies, so authenticated clients see exactly their leagues' rows.
- Provenance survives: `source` (`'draft' | 'pickup'`), `round`/`pick_number` (draft) or `bid_id`/`amount_paid` (pickup), `holding_id` (the base row's id, e.g. for drop-movie's `draft_pick_id`/`pickup_id` body).
- Read-only. Write paths (draft-pick, process-bids, drop-movie, trade validation/execution) still target the base tables, as do consumers that legitimately need dropped rows (score-notifications' notable-miss attribution) and Realtime subscriptions (views can't join the publication — the draft board subscribes to `draft_picks`).

Shared consumers already on it: `team_active_roster()` (SQL, feeds scoring), `_shared/roster-holdings.ts` (Edge), `apps/frontend/utils/holdings.ts` + `TeamHolding` in `apps/frontend/types/index.ts`, `apps/discord-bot/src/utils/roster.ts`.

---

## 3. Tech Stack & Local Development

- **Frontend:** Next.js 15 + React 19 + Tailwind CSS 4
- **Auth:** Supabase Auth (JWT tokens, email/password, Discord OAuth)
- **Backend:** Supabase Edge Functions (Deno runtime)
- **Database:** Supabase PostgreSQL with RLS
- **Storage:** Supabase Storage (avatars)
- **Real-time:** Supabase Realtime subscriptions
- **Jobs:** Vercel Cron → Edge Function for scoring and bid processing
- **Movie Data:** TMDb (upcoming, search, details) + MDBList (reviews/scores)
- **Email:** Supabase (built-in email auth) + Resend (transactional, bid notifications)
- **Deployment:** Vercel (frontend) + Supabase (backend/DB)

### Local Development Environment

**IMPORTANT:** This project uses **local Supabase** for development (not hosted Supabase).

```bash
# Start local Supabase (Docker required)
npx supabase start

# Local Supabase URLs (default)
# API: http://127.0.0.1:54321
# Studio: http://127.0.0.1:54323
# DB: postgresql://postgres:postgres@127.0.0.1:54322/postgres

# Stop local Supabase
npx supabase stop
```

Environment variables for local development are in `.env.local`:
- `NEXT_PUBLIC_SUPABASE_URL` - Local Supabase API URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` - Local anon key
- `TMDB_API_KEY` - TMDb API key (required for movie search/browse)
- `MDBLIST_API_KEY` - MDBList API key (required for score updates)

### Supabase Database Commands

**CRITICAL: Understand these commands before running them to avoid data loss!**

| Command | Effect | Data Loss? | When to Use |
|---------|--------|------------|-------------|
| `npx supabase migration up` | Applies only NEW/pending migrations | **No** | Adding new tables, columns, or policies |
| `npx supabase db push` | Pushes local schema changes to DB | **No** | Syncing schema without full reset |
| `npx supabase db reset` | **DESTROYS ALL DATA**, re-runs all migrations from scratch | **YES - TOTAL** | Only when you need a fresh start or schema is corrupted |
| `npx supabase db reset --no-seed` | Same as above but skips seed.sql | **YES - TOTAL** | Fresh start without seed data |

**Best Practices:**
1. **Always use `migration up`** when adding new migrations - it preserves existing data
2. **Never use `db reset`** unless you explicitly want to wipe all data (users, leagues, etc.)
3. **Create a backup** before any destructive operation: `npx supabase db dump -f backup.sql`
4. **Use seed.sql** for test data you want restored after resets

**Example - Safe workflow for new migrations:**
```bash
# Create a new migration file
npx supabase migration new my_new_feature

# Edit the migration file in supabase/migrations/

# Apply ONLY the new migration (preserves data)
npx supabase migration up

# Verify it worked
npx supabase db diff
```

**Example - When you DO need a reset:**
```bash
# Backup first (optional but recommended)
npx supabase db dump -f backup_$(date +%Y%m%d).sql

# Reset database (ALL DATA WILL BE LOST)
npx supabase db reset

# Re-register test users at /signup
```

### Deploying Edge Functions to Production

**CRITICAL: New Edge Functions require config.toml entry to work in production!**

Due to an [ES256 JWT verification bug in Supabase CLI](https://github.com/supabase/cli/issues/4453), all Edge Functions in this project must have `verify_jwt = false` in `config.toml`. Functions handle auth internally via `supabase.auth.getUser()`.

**Checklist for deploying a new Edge Function:**

1. **Add to `config.toml`** (required for production):
   ```toml
   [functions.my-new-function]
   verify_jwt = false
   ```

2. **Deploy the function:**
   ```bash
   npx supabase functions deploy my-new-function
   ```

3. **Push any related migrations:**
   ```bash
   npx supabase db push
   ```

   **Migration timestamps must sort after every migration already on main.** `db push`
   refuses a migration file that sorts before the last one applied in production, and the
   deploy workflow fails until it's renumbered. When a feature branch merges after other
   migrations have landed, renumber its migration past the newest one (precedents:
   `20260823130000_pickup_bid_priority_and_conditional_drops.sql`,
   `20260824120000_trade_offer_expiry.sql`).

**Common error if you skip step 1:** `{"code":401,"message":"Invalid JWT"}` even with valid auth token.

### RLS Best Practices

When writing or modifying Row Level Security policies, follow these patterns for optimal performance:

**1. Wrap auth functions in subqueries:**
```sql
-- GOOD: Evaluated once per query
WHERE user_id = (SELECT auth.uid())

-- BAD: Re-evaluated for every row
WHERE user_id = auth.uid()
```

**2. Add `TO authenticated` role to user-facing policies:**
```sql
-- GOOD: Skips evaluation for anonymous users
CREATE POLICY "..." ON table FOR SELECT TO authenticated USING (...)

-- BAD: Runs for all roles including anon
CREATE POLICY "..." ON table FOR SELECT USING (...)
```

**3. Use security definer helper functions for:**
- Breaking RLS recursion cycles (table A policy queries table B, table B policy queries table A)
- Reusable membership/ownership checks
- See `is_league_member()`, `is_league_owner()`, `is_team_owner()` in migrations

**4. Add supporting indexes:**
- Expression indexes for transformed columns: `CREATE INDEX ... ON table(LOWER(email))`
- Partial indexes for common filters: `CREATE INDEX ... ON table(col) WHERE status = 'active'`

Reference: https://supabase.com/docs/guides/database/postgres/row-level-security

### PostgREST Ambiguous Relationships

When a table has **multiple foreign keys to the same target table**, PostgREST cannot determine which relationship to use and returns error `PGRST201`. You must explicitly specify the FK constraint name.

**Tables with multiple FKs to `teams`:**
| Table | FK Columns | Use Case |
|-------|------------|----------|
| `draft_picks` | `team_id`, `counterpicked_by_team_id` | Team that drafted vs team that counterpicked |
| `trade_offers` | `initiator_team_id`, `recipient_team_id` | Trade proposer vs recipient |
| `trade_assets` | `from_team_id`, `to_team_id` | Asset source vs destination |
| `counterpicks` | `counterpicker_team_id`, `target_team_id` | Who counterpicked vs whose movie |

**Fix pattern:**
```typescript
// BAD: Ambiguous - returns PGRST201 error
.select(`*, teams (*)`)

// GOOD: Explicit FK constraint name
.select(`*, teams!draft_picks_team_id_fkey (*)`)
```

**Finding FK constraint names:**
```sql
SELECT conname FROM pg_constraint
WHERE conrelid = 'draft_picks'::regclass AND contype = 'f';
```

---

## 4. Remaining Work

- ⬜ Production deployment configuration
- ⬜ End-to-end tests (Playwright)
- ⬜ Mobile-responsive polish

---

## 5. Scoring System

### Fantasy Points Curve

Movies earn fantasy points from their Rotten Tomatoes Tomatometer score alone, using a baseline-relative curve (baseline 60 = RT's own "Fresh" line). It is Fantasy Critic's curve with the baseline moved from 70 to 60:

**Formula Tiers:**
| RT Score | Calculation |
|----------|-------------|
| 50-100 | RT − 60 (1 pt per point) |
| 40-49 | −10 − 0.5 pts per point below 50 |
| 30-39 | −15 − 0.25 pts per point below 40 |
| 20-29 | −17.5 − 0.125 pts per point below 30 |
| 10-19 | −18.75 − 0.0625 pts per point below 20 |
| Below 10 | −19.375 − 0.03125 pts per point below 10 |

Below 50, the slope halves every 10 points, so penalties approach an asymptote around -20 with no hard floor.

**Double points above 90% (league setting).** `leagues.double_points_over_90` is Fantasy Critic's "90+ Points Rule": when on, each point above 90 is worth 2. It is season-scoped, defaults to off for new seasons (seasons that predate the setting are on, the rule they were scored under), carries forward on rollover, and the owner can change it during setup and the draft. Once the draft is over it is locked (`update-league` refuses, and `guard_direct_draft_start` blocks direct row updates), so nobody drafts or counterpicks under one rule and is scored under another. A change re-scores the season in the same transaction (a DB trigger, so every write path counts). Counterpicks invert whichever rule applies — there is no separate counterpick rule.

- `movies.fantasy_points` always holds the **default** rule. A season's points are `league_fantasy_points(points, combined_score, double)` in SQL; `team_holdings.fantasy_points`, `counterpicks.fantasy_points` and `team_scores` already apply it. Only raw `movies` reads in a league context need the rule applied by hand (`leagueFantasyPoints` in the frontend's `utils/scoring.ts`, the bot's `utils/points.ts`, and `_shared/fantasy-points.ts` for Edge Functions).

**Examples:**
- 96% → **+36 pts** (96−60), or **+42** with double points (+6 more for the points above 90)
- 84% → **+24 pts** (84−60)
- 60% → **0 pts** (baseline)
- 35% → **-16.25 pts** (-15 − 0.25×5)

### Data Sources
- **Rotten Tomatoes (Tomatometer):** The only source that drives `fantasy_points`. Stored as `movies.combined_score`.
- **IMDb / Metacritic:** Still fetched from MDBList and stored in `reviews` for display context; they no longer affect scoring.

### Score Sync
- Nightly cron job fetches latest scores from MDBList
- Updates released movies, and rostered movies before release: a **pre-release score** is posted to Discord as soon as RT has one
- **Points count only from release day.** `movie_has_released()` (UTC date) gates every team-score leg, so standings, rank changes and standings posts wait for release; the release-day run rescores the movie's teams and posts that its score now counts (`movies.announced_before_release`). The frontend (`hasReleased`) and bot show a pre-release score muted, "at release". See "Pre-release scores" in `supabase/SCORING.md`
- **Release dates are US dates, except for international movies, which use their home country's.** TMDb's top-level `release_date` is the first opening anywhere (often a Wednesday abroad before the US Friday), so `movies.release_date` comes from `movieReleaseDate()` (`_shared/us-release-date.ts`, which documents the rule). International means TMDb's `origin_country` is set without the US; a co-production listing the US keeps its US date. `getMovieDetails` (drafts, bids, previews, `sync-movies`) and `sync-release-dates` apply it. Search and discover pass `region=US` and look up upcoming non-English results, and trending looks each upcoming result up (`_shared/discovery-dates.ts`). Any new TMDb read that stores or judges a release date must do the same. Projections' `film_corpus` stays on US dates
- Recalculates fantasy points and team totals after each sync
- A movie with no RT score yet is unscored (`combined_score` and `fantasy_points` are `NULL`, shown as "Pending")
- **Scored movies are locked.** Once a movie has a score (`fantasy_points` set) its outcome is known, so it can no longer be bid on (pickup or counterpick) or traded (itself, or the counterpick on it), released or not. Placement refuses it, `process-bids` cancels bids still pending on it (uncharged, `resolution_reason = 'movie_scored'`), `validate_trade_items` / `_shared/trade-validation.ts` refuse it with the same sentence, and `process-trades` expires open offers naming it. Drops, the draft and the draft's counterpick round are unaffected. See "Pre-release scores" in `supabase/SCORING.md`
- Discord score posts need a `SCORE_CHANGE_THRESHOLD` move. A movie is measured from its last *posted* score (`movies.announced_*`), never the previous run; see "Change threshold" in `supabase/SCORING.md`
- See `supabase/SCORING.md` for full architecture details

### Movie Projections (Beta) — plumbing

A projected Tomatometer for unreleased movies, learned from the track record of the people, franchise and label behind each film. Shown to every league as a Beta through `projections_display` (see [Feature Flags](#feature-flags)); every projections table is service-role only, so clients read projections only through `get-movie-projections`. Historical design: `docs/superpowers/specs/2026-08-26-movie-projections-design.md`; the code and this section win where they differ.

- **Corpus:** `film_corpus` / `film_people` / `film_credits` / `film_collections`, kept apart from `movies` because most rows are never in a league. Filled by `ingest-film-corpus` (Vercel Cron → `/api/cron/ingest-film-corpus`, 02:00/07:00/12:00/15:00/19:00 UTC; MDBList rate-limits a run after ~100 lookups, so five runs are what reach the daily budget) in three stages per run, each with its own wall-clock slice (`IngestConfig.stageBudgetMs`) inside the cron proxy's 55 s abort:
  1. **Seed.** A discover sweep of US limited, wide and digital releases (types 2/3/4) from 2012, runtime ≥ 70, vote floor 25 only to drop junk — never a post-release popularity filter. Each year resumes at its page in `film_corpus_seed_progress`; the current and previous year re-sweep weekly. League movies come from `team_holdings` (unreleased or released in the last 60 days) plus wishlists of active players in running seasons, at priority 100. **Before the sweep,** the ~400 most popular upcoming movies (`popularPages` × 20, the draft board's own discover query; window `popularWindow()`: to New Year, or through next year from October) are seeded at priority 75 (`PROJECTED_PRIORITY`). A movie never drops back a tier.
  2. **Metadata.** TMDb details for new rows, and a weekly refresh of unreleased rows at priority 75+ (dates move). Stores `us_wide_date` / `us_limited_date` / `us_digital_date`, `festival_premiere`, `keyword_flags`, `label_id` (curated map in `_shared/film-labels.ts`), `original_language`. **Expansion is one level deep and DB-driven:** directors, writers, top-3 cast and the collection of rows at priority 75+, league movies first, whose `film_people.credits_fetched_at` / `film_collections.parts_fetched_at` is NULL; predecessors land at priority 50 and are never expanded. Unreleased league movies get one `film_feature_snapshots` row per week.
  3. **Ratings.** MDBList for released rows, reserved 25 calls at a time and fetched 4 at a time. Re-polled weekly until `rt_settled_at` (≥ 20 reviews and ≥ 60 days past release) or 74 days out; transient failures back off (`ratings_error_count`). The one pre-release exception: rows at priority 75+ opening within `PRE_RELEASE_WINDOW_DAYS` (21) are polled once per UTC day, so early reviews reach their projection; such a score never settles before release.
  Progress is in `job_runs.metadata` (`remaining_metadata`, `remaining_expansion`, `remaining_ratings`, `mdblist_used_today`, `mdblist_stopped`, `deadlines`).
- **Dates and labels for the model:** use `film_corpus.effective_release_date` (generated: wide → limited → digital → TMDb primary) for release month, backtest year and earlier-films windows; TMDb's `release_date` is often a festival date. Train only on rows with `rt_settled_at`. `vote_count` / `vote_average` are post-release for history and never features.
- **Quota:** ingestion reserves through `reserveApiCalls` under `mdblist:projections` before every MDBList call, always leaves `MDBLIST_SAFETY_RESERVE` (150) of the account's daily cap unspent, and spends nothing when MDBList's `/user` counter cannot be read.
- **Model:** `_shared/projection-model.ts` (pure; features in `projection-features.ts`, ridge in `ridge.ts`). Ranges are split-conformal on forward-chained residuals grouped by quartile of projected logit, with documentaries in a band of their own (`calibrate` / `bandFor`): residual spread barely varies with track-record coverage or genre, but does with projected level. Models stored before this (`calibration.by` absent) keep reading their coverage bands until the next refit. Corpus rows are read through `_shared/projection-corpus.ts` (`loadCorpus`, paged), shared by the fit job and `scripts/backtest-projections.ts`.
- **Fitting:** `fit-projection-model` (Vercel Cron → `/api/cron/fit-projection-model`, 10:00 UTC on the 1st) is a no-op until `projections_ingestion` is on, and skips with fewer than 500 settled films. It fits on settled rows, stores the model through `activate_projection_model(coefficients, metrics)` (service-role RPC: next version + the only active row, one transaction; `metrics` holds forward-chained `mae_rt` vs `baseline_mae_rt`), then upserts `movie_projections` for rows at priority 75+ with no `rt_settled_at` (priority 75 only until release), never touching frozen rows. `/api/cron/refresh-projections` (19:30 UTC daily, after the last ingestion run) posts `{ mode: 'refresh' }` to the same function, which re-projects those rows with the active model and no refit (job name `refresh-projections`), so cached projections never wait a month for new early reviews or track records. The fit starts from the active model's per-factor shrinkage instead of re-searching it (the search costs ~10× the CPU; the backtest owns it).
- **Serving:** `get-movie-projections` (`POST { league_id, tmdb_ids }`, 1–100 ids, active members only, or the service role for the Discord bot, which answers for its linked channel's league) reads `projections_display` **first** and answers `{ enabled: false }` when it is off, or when `config.series_ids` is set and does not list the league's series (it is unset today, so every league is served). When on it serves cached `movie_projections` rows — `null` for uncached, frozen, or released-and-scored movies — with `expected_points` resolved by the league's `double_points_over_90` (`toMovieProjection`); `model_version` is the highest version among the rows served (0 when none). Lists only ever read the cache. The bot's `/movie`, `/roster` and `/top-available` show the same one-number reading as the web chip (`apps/discord-bot/src/utils/projections.ts`), only for movies with no score yet.
- **On view:** with `compute: true` (exactly one id, sent when a player opens a movie: `useViewedMovieProjection` on web, `projectViewed` on iOS), a movie with no cached row is projected on the spot by `projectOnDemand` (`_shared/projection-on-demand.ts`), limited per user (`movie_projection`). It joins `film_corpus` at priority 75 (`seed_source = 'viewed'`, never who viewed it), so the crons keep it fresh. It spends TMDb only, never MDBList, so a first projection rests on the track records already in the corpus (`partial`). `loadCorpusFor` reads just the rows that can affect that movie and must keep giving the same features as `loadCorpus` (there is a test for it).
- **Freezing:** `update-scores` calls `freezeProjection` (`_shared/projection-freeze.ts`) after each successful score: only once the movie has released (a pre-release festival score is never the outcome), stamping `frozen_at` once and keeping `actual_rt` current so it ends at the settled score.
- **Live accuracy:** every fit and refresh stores the week's first projection of each movie still to open in `movie_projection_snapshots` (ISO week; once without and once with early reviews, so at most two rows a week; with-review rows keep the Beta prior for refitting the discount). The `projection_accuracy` view (Studio-readable) puts each snapshot next to the released movie's Tomatometer with `lead_days` / `lead_bucket`. `_shared/projection-accuracy.ts` summarizes it into `job_runs.metadata.accuracy` (one forecast per film: headline = pre-review, 7+ days out; by lead bucket; with early reviews) and `fitEarlyReviewDiscount` reports which discount would have fit the settled early-versus-final pairs — **report-only**, flagged `sufficient` from 30 pairs; the model's `early_review_discount` changes only when an owner decides. The monthly fit calls `alertOps('Projection accuracy drift')` when, over films released in the last 120 days (10+ films), the headline MAE is worse than the genre baseline, the bias exceeds 10 points, or the 50% range holds under 30% / over 70%.

---

## 6. Draft System

### Draft rules and mutations

- Draft order is snake (1-2-3…3-2-1), using `draft_slots` rounds. There are no implemented per-pick timers, auto-picks, or automatic draft-window endings.
- The owner configures order during setup and starts through `start_draft`. Order, membership changes, and start share a database league lock. Direct client writes cannot bypass these rules.
- Frontend draft requests send `{ league_id, tmdb_id, expected_pick, request_id }`. Counterpicks use `movie_id` instead of `tmdb_id`. `expected_pick` is the absolute one-based slot; keep the UUID for an uncertain retry. Older callers may omit these two fields, but cannot rely on lost-response idempotency without a stable request ID.
- Draft mutations have a 30-second client deadline, including auth and response-body waits. A timeout is an uncertain result: reconcile fresh state and preserve the request UUID for retry; it does not prove the database rolled back.
- `draft-pick` resolves canonical TMDb metadata before upserting a movie. Client `movie_data` cannot establish identity or eligibility. Unknown/past dates and earlier-season releases cannot be drafted; failed lookups do not create incomplete rows.
- Service-only `commit_draft_pick` / `commit_counterpick` validate membership, phase, turn, and availability under a league lock. Receipts bind actor, movie, league, and original slot; replay returns the current phase even after completion.
- All draft picks must exist before the owner starts or skips counterpicks. Counterpicks use reverse snake order. The owner can explicitly end remaining counterpicks with confirmation, preserving picks already made. This handles rounds with no eligible opponent movies left.
- Activation initializes missing budgets from the league's `faab_budget`, preserves existing balances, and recalculates scores in the same transaction. A failure rolls back the final pick/phase change.

### Discovery, updates, and delivery

`MoviePicker` owns its tab/search/filter state. Browse and title search use one upstream TMDb page per client page, retain empty-page navigation, and label counts as loaded available movies. Unsupported filter combinations are explained; wishlist search filters locally. “Next 30 Days” spans calendar-year boundaries. TMDb ratings, vote counts, and minimum-rating controls are absent from the product; RT remains the fantasy-scoring source.

`useDraftState` refreshes league, active participants, picks, and counterpicks together after subscription, recovery, focus/online, auth refresh, and mutations. It coalesces superseded reads and applies a request deadline. A unique channel topic per mount avoids the installed SDK's asynchronous same-topic cleanup race. SDK retries own the connection; the UI identifies the bounded polling fallback as periodic updates.

Draft notifications use `draft_notification_outbox`, enqueued in the mutation transaction for existing enabled channels with draft notifications enabled: draft start, each pick, counterpick-round start, each counterpick, and activation. A post @mentions the next player only if they are still on the clock when it is delivered. The authenticated `process-draft-notifications` cron worker leases and delivers events in channel order, records bounded retries, and respects preference changes. Delivery is at least once: a successful webhook followed by a lost acknowledgement can be repeated. Notification failures do not change a saved pick's response.

### Auto-draft

Behind the `auto_draft` flag. A team's turns are picked for it while `team_auto_draft.enabled`; players switch their own through `set-auto-draft`, and the commissioner can switch anyone's (never choose how they pick).

- **One order, two readers.** `_shared/auto-draft-choice.ts` (pure) yields what comes next; the bot and the "Would pick next" preview (`get-auto-draft`) both use it, so they cannot disagree. Wishlist = ranked movies in order, then unranked by popularity; Projected = highest `movie_projections` points (offered only where `projections_display` allows and the season has some); Popular = TMDb's list for the season. Every mode ends in Popular. A Tomatometer that is already out (`movies.combined_score`, else `film_corpus.rt_critic`) replaces the projection, and one worth negative points rules the movie out unless the player ranked it. Counterpicks ignore the mode: expected to lose points (worst first), then unknown (least popular first), then expected to earn.
- **The mode and ranking are private.** `mode` has no column grant, so a client `select('*')` on `team_auto_draft` fails: use `AUTO_DRAFT_COLUMNS`. `wishlist_ranks` is readable by its owner only, whatever the wishlist's sharing, and written through `set_wishlist_ranking`. The "Auto" tag must never say how a pick was chosen.
- **Running.** Every draft mutation calls `startAutoDraft` (`EdgeRuntime.waitUntil`), which picks while consecutive turns are on auto-draft, pausing 5 seconds before each so the board can be followed and the player can still pick. `process-auto-drafts` (Vercel Cron, every minute) picks up whatever a run left. Both commit through `commit_auto_draft_pick`, which rechecks the switch, flag and turn under the league lock, so a switch turned off or a manual pick always wins.
- `draft_picks.auto_drafted` / `counterpicks.auto_drafted` mark the bot's picks, on the board and in Discord. Teams on auto-draft get no "your turn" notice or @mention.
- When nothing can be picked, or lookups have failed for 10 minutes, the player and commissioner are told once per turn (`report_auto_draft_stuck`). The bot never takes a worse movie because a lookup failed: it retries every minute, and a person can pick meanwhile.

See `docs/PLAN-draft-production-readiness.md` for verification evidence and release gates.

---

## 7. Bidding System (Pickup Phase)

After the draft completes, leagues can enable a **bidding phase** where teams compete to pick up undrafted movies.

### Configuration

League owners configure bidding via `/league/[id]/settings`:
- **bidding_enabled:** Toggle bidding on/off
- **bidding_start_date / bidding_end_date:** Active window
- **min_bid / max_bid:** Bid amount constraints (optional)

### Bid Lifecycle

```
1. Team places bid on undrafted movie
   └── place-bid validates: league active, movie available (not owned,
       released or scored), amount valid
       └── Creates pickup_bid with status='pending'
       └── Sends "outbid" email to previous high bidder (if any)

2. Other teams can counter-bid
   └── Higher bid replaces current high bid
   └── Original bidder notified via email

3. Bidding window closes OR manual processing
   └── process-bids cron job runs
       └── For each movie with bids:
           ├── Highest bid wins → status='won', draft_pick created
           └── Other bids → status='lost'
       └── Email notifications sent to all bidders
```

### Bid priority and conditional drops

Teams may bid past a full roster. Two mechanisms keep that safe, both mirroring
the counterpick system:

- `pickup_bids.priority` ranks a team's own pending bids (1 = wanted most). It
  never decides who wins a contest — the highest bid does. It decides which of
  a team's own winning bids it keeps when it wins more than it has room for.
  Priorities are **not** unique; gaps and duplicates normalize at processing
  time, which keeps cancels and reorders from needing a transaction just to
  avoid transient collisions. Reordered via `set-bid-priorities`.
- `pickup_bids.conditional_drop_draft_pick_id` / `conditional_drop_pickup_id`
  name a holding released only if that bid wins. `drop_limit` is charged only on
  execution — a losing bid costs nothing. A target that has become undroppable
  (released, counterpicked, traded away) **degrades the bid to a plain one**
  rather than voiding it: the team wanted the movie, and the drop was only the
  means of paying for it.

Roster slots are **pooled**: bidding capacity is `total_slots` minus all active
holdings from `team_holdings`, draft picks and pickups alike. `draft_slots` only
governs how many arrive in the draft. That is what lets a team drop a badly
drafted movie to make room for a pickup.

`place-bid` deliberately has **no** capacity gate. A slot can free up before
processing, so refusing the bid a week early forecloses that; a bid that still
cannot be honored loses at processing with reason `no_slots`.

That loss happens **in the run the bid falls due**, contested or not: a contest
the resolver leaves unawarded marks every pending bid on it `lost`. Never leave
one pending "for a later run" — past its `processing_deadline` it can no longer
be cancelled, yet it still shows as live and is re-resolved every week, so it
wins whenever a slot next frees up. Closing out is only sound if resolution sees
nothing but awardable contests with fully read inputs, so before resolving,
movies that released or got a score while bids were pending are voided (as
counterpick contests are), and a league where any input could not be *read* is
held whole for the next run as a job error — a failed read is not a full roster.
Outbid bids remain committed offers until cancelled or processed. After every
counter window closes, both pickup and counterpick contests consider all
`active` and `outbid` bids: if a higher bidder cannot take the movie, award it
to the highest eligible runner-up at that runner-up's own bid amount. Each
team's priority, remaining budget, slots, and drop allowance still bind.
Lower-priority contenders wait for higher-priority affordable offers to resolve;
closed dependency cycles retain their current price/time leaders. Both pending
statuses can be cancelled until the existing cutoff. Cancelling a runner-up
does not promote other bids or reset response windows.

Lost and cancelled bids persist `resolution_reason` on the bid row, independent
of notifications. Pending and won rows clear it; historical unknown reasons
remain NULL. `/bid-results` reports both bid types and cancellations from these
rows. Results posts explicitly flag leagues with processing errors as pending.
Retries reconcile leftover offers against existing awards before reserving
capacity or executing drops. Confirmed weaker offers lose as outbid; uncertain
prior accounting, capacity-loss reasons, or reused bids after a drop hold the
league for reconciliation instead of replaying the award. Results identify
these as previous awards without counting a new win.

`BidPriorityList`'s cut line forecasts the same rules via `forecastBidFits`,
including remaining drop allowance, target eligibility, and whether each bid
uses an open slot or a conditional drop;
`scripts/tests/bid-fit-forecast.test.cjs` checks it against the resolver.

The bids-channel results post reports **every bid a run settles** — leaders and
outbid bids, pickups and counterpicks — naming the team: won, outbid, couldn't be
honored (and why), or cancelled. The one exception is bids cancelled because
their season finished; `completeLeague()` announces that. `process-bids` records
outcomes where they are decided, through `recordVoided` (every void path) and
`recordResolvedContest` (every resolved contest), into a per-kind
`ResultsLedger`; `_shared/bid-results-announcement.ts` renders it, splitting a
busy league's post across messages rather than truncating it. A new way for a
bid to settle must go through one of those helpers, or that bid silently drops
out of the announcement.

`_shared/bid-resolution.ts` resolves both bid types — every contest together, at
most one award per team per pass, then re-check capacity (slots, budget, drop
allowance). **Do not go back to resolving contests independently**: that is what
let teams exceed both their roster cap and their budget. Keep the module free of
Supabase calls; its testability without a database is why the ordering rules are
trustworthy.

### Edge Functions

| Function | Purpose |
|----------|---------|
| `place-bid` | Create/update bid with validation |
| `cancel-bid` | Cancel pending bid before processing |
| `process-bids` | Resolve all pending bids (cron) |

### Frontend Components

```
/league/[id]/bidding           # Bidding page
├── BiddingPanel               # Available movies to bid on
├── BidCard                    # Individual bid display
├── PlaceBidModal              # Bid placement form
└── useBidding hook            # Bid state management
```

---

## 8. Trading System

Teams can trade movies with each other during the active season.

### Configuration

- **Fantasy Budget:** Teams have a budget for bidding and trading. "Fantasy Budget"
  is the user-facing term everywhere (shortened to "Budget" in tight UI); the older
  fantasy-sports jargon "FAAB" must not appear in UI copy, Discord embeds, emails,
  docs, or any string that can reach a user.

  That last clause includes **messages returned by DB functions**. `validate_trade_items()`
  is re-run inside `execute_trade()` under the trade row lock, and `approve-trade`
  returns that refusal to the commissioner as the HTTP error body — so its wording is
  user-facing even though `_shared/trade-validation.ts` usually answers first. Both
  validators are worded identically on purpose (see
  `20260816120000_rename_faab_in_trade_validation.sql`); change them together.

  What keeps the old name, deliberately: `leagues.faab_budget`,
  `trade_assets.faab_amount`, the `faab` key inside the `trade_offers` items JSONB,
  the `get_league_faab_budget()` function, and plpgsql locals like `v_faab`. Those
  are schema identifiers, not display text. Renaming them means a migration that
  rewrites stored JSONB on a live table — a separate change, not a terminology sweep.
- **Review Period:** Optional window for league review before trades execute
  (`leagues.trade_review_enabled`, `leagues.trade_veto_hours`, default 24h)
- **Veto:** League owner can veto trades during that window
- **Approve:** League owner can also end that window early and process the trade
  immediately — the two commissioner answers to a review are symmetric

### Trade Lifecycle

```
1. Team proposes trade
   └── propose-trade creates trade with status='proposed'
       └── Specifies movies from each side

2. Recipient responds
   └── respond-trade: accept or reject
       ├── Accept + trade_review_enabled → status='review',
       │   review_ends_at = now() + trade_veto_hours
       ├── Accept + review disabled → status='accepted' (executes on the next
       │   process-trades run)
       └── Reject → status='rejected'

3. Counter-offers
   └── counter-trade modifies the proposal
       └── Original proposer can accept/reject/counter

4. Commissioner review (status='review')
   ├── veto-trade  → status='vetoed', nothing moves
   ├── approve-trade → executes NOW, status='completed', approved_by stamped
   └── neither → the trade executes on its own once review_ends_at passes

5. Processing
   └── process-trades cron (Vercel Cron, every 5 min) executes trades that are
       'accepted' or whose review window has expired, and expires any trade that
       no longer validates -- including any open offer naming a scored movie
       (expire_scored_trade_offers), since a scored movie can't be traded
```

**Nothing else executes a trade.** `execute_trade()` has exactly two callers:
`process-trades` (deadline reached) and `approve-trade` (commissioner said so
early). Both must check `success` in its JSONB return value — it reports
business-rule refusals there rather than by raising — and both notify through
`_shared/trade-completion.ts` so the two paths cannot drift.

### Competing Trades

Several open offers may name the **same movie**, and two teams may have more than
one open offer between them. Nothing blocks the overlap at proposal time — this
is deliberate, and mirrors Fantasy Critic's model.

Only one of them can ever execute. The guarantee is **late-bound**, not enforced
up front:

- `execute_trade()` locks the trade row `FOR UPDATE` and re-runs
  `validate_trade_items()` for both sides, which re-checks live
  `draft_picks`/`pickups` ownership. Whichever competing offer reaches that point
  second sees the holding already gone and refuses.
- On success, `execute_trade()` expires every other open offer naming a holding
  it moved (`veto_reason` explains why) and returns them as `invalidated_trades`;
  `process-trades` notifies both parties of each.
- `get_contested_source_ids(league_id)` reports holdings claimed by more than one
  open offer. `get-trades` uses it to add `contested_source_ids` per offer, which
  drives the "Contested" badge on `TradeOfferCard`. It returns counts only —
  never who else is bidding — so it cannot leak trade contents past
  `trade_offers` RLS.

**Do not re-add a proposal-time uniqueness check on trade movies.** A trigger
(`validate_trade_movies_trigger`) and a per-team-pair unique index used to do
exactly that; both were dropped in `20260809120000_allow_competing_trades.sql`
because they blocked the competing-offer behavior users asked for. The
re-validation inside `execute_trade()` is what protects the data — see
`tests/competing-trades.test.ts`.

### Edge Functions

| Function | Purpose |
|----------|---------|
| `propose-trade` | Create trade proposal |
| `respond-trade` | Accept or reject trade |
| `counter-trade` | Counter-offer on trade |
| `cancel-trade` | Cancel pending trade |
| `veto-trade` | League owner vetoes trade during review |
| `approve-trade` | League owner approves a reviewed trade and executes it immediately |
| `get-trades` | List trades for league |
| `process-trades` | Process pending/expired trades (cron) |

### Counterpicks × drops × trades (policy)

- A **pending** counterpick bid blocks a drop only when `leagues.counterpicks_block_drops` is on; a cancelled/lost bid doesn't count, so only `active`/`outbid` bids block.
- An **awarded** counterpick blocks a drop for both draft picks and pickups (`counterpicked_by_team_id` is checked the same way for each).
- Drops are only allowed while the league is `active`, regardless of counterpick state.
- Counterpicks deliberately **survive drops** and keep scoring the inverted points for the counterpicker — this matches Fantasy Critic's ruleset and is not an oversight; see the comment on `recalculate_team_score_with_counterpicks()`.
- **Counterpicks are tradeable assets in their own right** (`20260822120000_allow_trading_counterpicks.sql`). A trade item's `source` is `'draft_pick' | 'pickup' | 'counterpick'`; for a counterpick, `source_id` is `counterpicks.id`. Ownership is `counterpicker_team_id` — there is no `dropped_at` to check, since a counterpick survives a drop of its movie.
- The invariant is that **no team may finish a trade holding both a movie and the counterpick against it** (`counterpicks_not_own_movie`). That rejects two shapes: a counterpicked movie sent to its counterpicker, and a counterpick sent to the team holding its target. Both are judged on **post-trade** ownership, so the swap — movie one way, the counterpick on it the other — is legal and does execute.
- Because both of a counterpick's team columns can move in one trade and the CHECK is not deferred, `execute_trade()` moves every roster holding first and then calls `settle_counterpicks_for_trade()`, which writes `counterpicker_team_id` and `target_team_id` in a **single statement**. There is no valid one-column-at-a-time ordering — don't reintroduce one. That function supersedes `retarget_counterpicks_for_holding()`, which was dropped.
- `execute_trade()` also syncs the denormalized `draft_picks`/`pickups.counterpicked_by_team_id` and rescores **both** teams (counterpick points move between them).
- Counterpick slot capacity (`draft_counterpick_slots` / `bidding_counterpick_slots`, counted per phase) is enforced in `_shared/trade-validation.ts`, alongside `validateRosterSpace` — counterpicks do not consume roster slots.
- `process-bids` revalidates counterpick bid targets at processing time: a bid that has become self-targeted (or targets a movie that was dropped or is now owned by the bidder) is voided uncharged rather than awarded, and surviving bid display rows are retargeted to the current holder.

---

## 9. Testing Strategy

### Edge Functions Testing (Deno)

Edge Functions use **Deno's native testing framework**. Tests are located alongside each function.

#### Test Structure
```
supabase/functions/
├── deno.json                    # Test config with imports
├── _shared/
│   ├── _mock-client.ts          # createMockDbClient (in-memory client: filters, upsert, neq, not-is-null, deferred update().eq().in().is()), stubFetch
│   ├── utils.ts
│   ├── utils.test.ts            # Shared utility tests
│   └── email.test.ts            # Email module tests
├── tests/                       # Integration tests (14+ files)
│   ├── _setup.ts                # Test utilities, auth helpers
│   ├── create-league.test.ts
│   ├── join-league.test.ts
│   ├── draft-pick.test.ts
│   └── ...                      # More test files
└── [function-name]/
    └── index.ts
```

#### Running Tests
```bash
# From project root
npm run test:functions

# Or directly (requires Deno installed)
cd supabase/functions && deno task test

# Watch mode
npm run test:functions:watch
```

#### Writing Tests

**1. Use the mock utilities:**
```typescript
import { createMockDbClient, stubFetch, type MockDb } from '../_shared/_mock-client.ts'

const db: MockDb = { movies: [{ id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', tmdb_id: 1, title: 'X' }] }
const client = createMockDbClient(db, { unique: { movies: ['tmdb_id'] }, rpc: { calculate_movie_score: 12 } })
const { calls, restore } = stubFetch((url) => url.includes('api.mdblist.com') ? new Response('{}', { status: 200 }) : undefined)
try { /* call the handler with `client` */ } finally { restore() }
```

**2. Test categories to cover:**
- Authentication (401 responses)
- Input validation (400 responses)
- Authorization (403 responses)
- Business logic (turn validation, capacity checks)
- Success paths (201/200 responses)
- Error handling (500 responses, race conditions)

**3. Important: Use valid UUID format (8-4-4-4-12 hex chars):**
```typescript
// CORRECT
const validId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'

// WRONG - will fail isValidUUID()
const invalidId = 'league-uuid-1234-5678-90ab-cdef12345678'
```

### Integration Tests

Integration tests run against actual local Supabase instance:

```bash
# Run integration tests (requires local Supabase running)
npm run test:functions:integration

# Run specific test file
cd supabase/functions && deno test tests/create-league.test.ts
```

---

## 10. Known Issues & Technical Debt

### Medium Priority
1. **CORS:** Currently allows all origins (`*`). Should restrict in production.
2. **get-leagues:** No pagination for large league lists.
3. **update-scores:** 50 movie limit per batch is conservative.

### Low Priority
4. **Input validation:** Missing validation for draft dates, max_participants bounds.
5. **Error messages:** Some are generic, could be more specific for debugging.
6. **Frontend tests:** No unit tests yet. E2E tests in progress.

---

## 11. Additional Documentation

| File | Purpose |
|------|---------|
| `docs/OAUTH.md` | Discord OAuth setup instructions |
| `docs/PLAN-account-linking.md` | Account linking design document |
| `docs/archive/TRADING_TECH_DEBT_RESOLVED.md` | Historical trading system fixes |
| `supabase/SCORING.md` | Nightly score update architecture |
| `supabase/functions/TESTING.md` | Edge Function testing guide |
| `supabase/README.md` | Supabase local development setup |
| `docs/CLOUD-SESSIONS.md` | Claude Code cloud environment setup (network allowlist, setup script, provider keys). If the local stack isn't running in a cloud session, run `scripts/cloud-session-start.sh` |

---

End of Developer Context
