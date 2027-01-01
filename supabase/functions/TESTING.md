# Edge Functions Testing Guide

This document describes the testing infrastructure for Supabase Edge Functions in the Fantasy Reel project.

## Quick Start

For the draft release gate, use the isolated PR CI workflow rather than a broad
run on an unhealthy shared Docker stack. CI initializes a new empty database
from the checkout's migrations; no reset is needed. Before local expensive
suites, export the same stack's `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`, then run
`node scripts/check-draft-stack.cjs` from the repository root under Node 24.21.0.
The probe refuses non-loopback origins. Diagnose a failed probe before retrying.

The Node 24 Playwright trace probe and complete browser checks are defined in
`.github/workflows/e2e-tests.yml`. The browser suite runs against a production
build and real Auth, database, Edge Functions, and Realtime. Draft movie-provider
fixtures are canonical cache rows; CI uses an inert provider key and no external
notification credentials. These checks do not verify live provider contracts.

```bash
# 1. Start local Supabase
npx supabase start

# 2. (First time only) Create the .env.test file
cp supabase/functions/.env.test.example supabase/functions/.env.test

# 3. Run tests
npm run test:functions
```

## Test Structure

```
supabase/functions/
├── deno.json              # Test configuration with tasks and imports
├── .env.test              # Environment variables for local testing
├── tests/
│   ├── _setup.ts          # Test utilities, factories, and helpers
│   ├── create-league.test.ts
│   ├── draft-pick.test.ts
│   ├── get-leagues.test.ts
│   └── ... (other test files)
└── _shared/
    ├── utils.test.ts      # Unit tests for shared utilities
    └── email.test.ts      # Unit tests for email functions
```

## Test Types

### Unit Tests (`_shared/*.test.ts`)
- Test pure functions without external dependencies
- Run without Supabase services
- Fast execution, no setup required

### Integration Tests (`tests/*.test.ts`)
- Test actual Edge Functions via `client.functions.invoke()`
- Require local Supabase running
- Test authentication, validation, and business logic
- Never call third-party APIs — see below

### Database Tests (`supabase/tests/*.sql`)
- Run `npx supabase test db` from the project root after applying migrations.
- Verify transactional rollback, RLS, and frozen season history against Postgres.
- Fixtures run inside a rolled-back transaction. These tests take table locks;
  run them before API or browser suites, not concurrently on the same database.
- The E2E CI job runs them before browser tests.

### External API Tests (opt-in)
A few steps in `tests/update-scores.test.ts` and `tests/sync-release-dates.test.ts`
call the **live MDBList and TMDb APIs**. They are skipped by default and run only
under `RUN_EXTERNAL_API_TESTS=1`:

```bash
npm run test:functions:external   # from project root
deno task test:external           # from supabase/functions
```

**Why they are opt-in.** MDBList allows 1000 requests/day on the same account the
production nightly score sync uses, so a few full-suite runs could starve the
cron job. Worse, an exhausted quota surfaces as `movies_fetched: 0` — identical
to a real regression. The cost also scaled with the local database: `update-scores`
default mode processes every stale released movie (up to 30, one call each), and
`sync-release-dates` fans out across the entire rostered set, so the bill grew
silently as test data accumulated.

**What is left in the gate.** Only contract tests — the one thing mocks can't do
is catch MDBList or TMDb changing response shape, auth, or field names. Everything
else is asserted against mocks in `_shared/update-scores.test.ts` and
`_shared/sync-release-dates.test.ts`.

When adding a test that would hit a third-party API, gate it the same way:

```typescript
import { RUN_EXTERNAL_API_TESTS } from './_setup.ts'

await t.step({
  name: 'describes the real-API contract',
  ignore: !RUN_EXTERNAL_API_TESTS,
  fn: async () => { /* ... */ },
})
```

## Running Tests

### Prerequisites

Start local Supabase (this automatically serves Edge Functions):

```bash
npx supabase start
```

> **Note:** You do NOT need to run `npx supabase functions serve` separately. The `supabase start` command serves Edge Functions automatically at `http://127.0.0.1:54321/functions/v1/`.

### Commands

**IMPORTANT:** Always use these commands - they automatically load the correct environment variables.

```bash
# From project root (RECOMMENDED)
npm run test:functions           # Run integration tests
npm run test:functions:watch     # Run in watch mode
npm run test:functions:external  # Opt-in: also hits live MDBList/TMDb

# From supabase/functions directory
deno task test                   # Integration tests only
deno task test:unit              # Unit tests only
deno task test:all               # All tests
deno task test:watch             # Integration tests with watch mode
deno task test:external          # Opt-in: also hits live MDBList/TMDb
```

> **Warning:** Do NOT run `deno test` directly - it won't load the `.env.test` file. Always use `deno task test` or `npm run test:functions`.

## Writing Tests

### File Naming
Tests must use `.test.ts` suffix (not `-test.ts`) for Deno's test discovery:
- ✅ `create-league.test.ts`
- ❌ `create-league-test.ts`

### Test Structure Pattern

```typescript
import { assertEquals, assertExists } from '@std/assert'
import { createTestFactory, getAnonClient, uniqueName, invokeFunction } from './_setup.ts'

Deno.test({
  name: 'function-name',
  // Disable sanitizers - Supabase client has internal intervals
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async (t) => {
    const { client, secondClient, factory } = await createTestFactory()

    // Test unauthorized access
    await t.step('returns 401 when not authenticated', async () => {
      const anonClient = getAnonClient()
      const result = await invokeFunction(anonClient, 'function-name', { body })
      assertEquals(result.error, 'Unauthorized')
    })

    // Test validation errors
    await t.step('returns 400 for invalid input', async () => {
      const result = await invokeFunction(client, 'function-name', { invalid: true })
      assertEquals(result.error, 'Expected error message')
    })

    // Test success cases
    await t.step('creates resource successfully', async () => {
      const { data, error } = await client.functions.invoke('function-name', {
        body: { valid: 'data' }
      })
      assertEquals(error, null)
      assertExists(data.resource)
      factory.trackLeague(data.resource.id) // Track for cleanup
    })

    // Always cleanup
    await t.step('cleanup test data', async () => {
      await factory.cleanup()
    })
  }
})
```

### Key Patterns

#### Using `invokeFunction` for Error Handling
The Supabase SDK's `functions.invoke()` returns `data: null` for non-2xx responses. Use the `invokeFunction` helper to properly extract error messages:

```typescript
// For tests that check error responses
const result = await invokeFunction(client, 'function-name', body)
assertEquals(result.error, 'Expected error message')

// For tests that check success responses
const { data, error } = await client.functions.invoke('function-name', { body })
assertEquals(error, null)
assertExists(data.resource)
```

#### Test Data Factory
Use `TestDataFactory` for creating test data with automatic cleanup:

```typescript
const { client, secondClient, factory } = await createTestFactory()

// Create test league
const { id: leagueId } = await factory.createLeague('Test League')

// Add second participant
await factory.addSecondParticipant(leagueId)

// Create drafting league (2 participants + started draft)
const draftingLeagueId = await factory.createDraftingLeague('Drafting League')

// Create active league (draft completed, ready for bidding/drops)
const activeLeagueId = await factory.createActiveLeague('Active League')

// Create pickup for testing drops
const pickupId = await factory.createPickupForUser(leagueId, client, movieData)

// Create draft pick for testing drops
const draftPickId = await factory.createDraftPickForUser(leagueId, client, movieData)

// Create league with invitation
const { leagueId, invitationId, token } = await factory.createLeagueWithInvitation('League')

// Track externally created leagues
factory.trackLeague(someExternalLeagueId)

// Cleanup at end of test
await factory.cleanup()
```

#### Unique Names
Use `uniqueName()` to avoid conflicts:

```typescript
const leagueName = uniqueName('my-test')  // "my-test-1737341234567-abc123"
```

## Test Utilities Reference

| Utility | Purpose |
|---------|---------|
| `createTestFactory()` | Creates authenticated clients and test factory |
| `getAnonClient()` | Creates unauthenticated client for 401 tests |
| `getAuthenticatedClient()` | Creates client for primary test user |
| `getSecondAuthenticatedClient()` | Creates client for secondary test user |
| `getThirdAuthenticatedClient()` | Creates client for third test user (multi-user tests) |
| `invokeFunction(client, name, body)` | Invokes function with proper error extraction |
| `uniqueName(prefix)` | Generates unique name with timestamp |
| `TEST_USER` / `TEST_USER_2` / `TEST_USER_3` | Test user credentials |

## Environment Variables

### Setup (First Time)

1. Copy the example file:
   ```bash
   cp supabase/functions/.env.test.example supabase/functions/.env.test
   ```

2. The default values use Supabase's standard local development keys, which should work out of the box.

### Required Variables

| Variable | Description | How to Get |
|----------|-------------|------------|
| `SUPABASE_URL` | Local API URL | Default: `http://127.0.0.1:54321` |
| `SUPABASE_ANON_KEY` | Anonymous JWT key | `npx supabase status` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role JWT key (for admin operations) | `npx supabase status` |

### Verifying Your Setup

```bash
# Check if Supabase is running and get the keys
npx supabase status
```

Look for the output:
```
         API URL: http://127.0.0.1:54321
     GraphQL URL: http://127.0.0.1:54321/graphql/v1
          DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres
      Studio URL: http://127.0.0.1:54323
        anon key: eyJhbGciOiJIUzI1...
service_role key: eyJhbGciOiJIUzI1...
```

Copy the `anon key` and `service_role key` to your `.env.test` if they differ from the defaults.

### Note on Standard Keys

Supabase uses standardized JWT keys for local development:
- These are **NOT** secrets - they are publicly known test keys
- They work across all local Supabase instances
- **NEVER** use these keys in production

## Troubleshooting

### "No test modules found"
- Ensure test files use `.test.ts` suffix (not `-test.ts`)

### "Missing required environment variables"
- **Are you running `deno test` directly?** Use `deno task test` instead
- Ensure `.env.test` exists in `supabase/functions/`
- Ensure local Supabase is running: `npx supabase status`

### "Edge Function returned a non-2xx status code"
- Use `invokeFunction()` helper to properly extract error messages
- Check that Supabase is running: `npx supabase status`

### "Connection refused" or "ECONNREFUSED"
- Local Supabase isn't running. Start it with: `npx supabase start`

### Resource/Op Leaks
- Use `sanitizeResources: false` and `sanitizeOps: false` in test definition
- Supabase client has internal intervals that trigger leak detection

### Test Assertion Mismatches
If tests fail with different error messages than expected, update the test assertions to match actual Edge Function behavior:
```typescript
// Check what the function actually returns
const result = await invokeFunction(client, 'function-name', body)
console.log('Actual error:', result.error)
```

## E2E Testing

Frontend E2E tests use Playwright, configured in `apps/frontend/playwright.config.ts` with `testDir` set to `./e2e/tests`. The 34 spec files under `apps/frontend/e2e/tests` are organized by area: accessibility, auth, bidding, draft, homepage, league, smoke, standings, team, theme, tours, and trading. Fixtures, helpers, and global setup/teardown live in `apps/frontend/e2e`.

### Running E2E Tests

Local Supabase must already be running. From the project root:

```bash
npx supabase start               # If not already running

npm run test:e2e                 # Run the full suite
npm run test:e2e:ui              # Playwright UI mode
npm run test:e2e:headed          # Run in a visible browser
npm run test:e2e:debug           # Run in debug mode

# Run a single spec or pattern
npm run test:e2e -- trading
```

`npm run test:e2e` runs `scripts/run-e2e-tests.sh`, which extracts the local Supabase keys, exports the environment variables, and passes any extra arguments through to Playwright.

### CI

The E2E Tests workflow (`.github/workflows/e2e-tests.yml`) runs these jobs at the same time, each on its own machine with its own fresh Supabase:

- **Database and unit tests:** pgTAP, draft state, Discord bot, and `_shared` tests.
- **API integration tests (4 shards):** `scripts/shard-function-tests.cjs` splits `tests/*.test.ts` by file size, so new files are picked up automatically. List a shard's files with `node scripts/shard-function-tests.cjs 2/4`.
- **Browser tests (3 shards):** Playwright's `--shard`, with Chromium, 2 workers, and no retries.

`E2E Tests (Chromium)` passes only if every job did. On a PR that only changes `apps/ios` or the iOS workflows, the test jobs are skipped and it passes; pushes to `main` always run everything. A test must not depend on data left by another file: they may run on different machines. The shared setup is `.github/actions/start-test-stack`; it leaves out Studio, postgres-meta and the log services, so a test that needs one must add it back there.

---

## Load Testing / Race Condition Testing

To test concurrent operations and race conditions, use the load testing script:

```bash
# Run concurrent trade operations test
npm run test:load:trades
```

### Manual Concurrent Testing

For quick race condition testing, use this approach in a Deno script:

```typescript
// scripts/test-concurrent-trades.ts
import { createClient } from '@supabase/supabase-js'

const NUM_CONCURRENT = 5
const SUPABASE_URL = 'http://127.0.0.1:54321'
const SUPABASE_ANON_KEY = '...'

async function testConcurrentBids(leagueId: string, movieId: string) {
  // Create multiple clients (simulating different users)
  const clients = await Promise.all(
    Array(NUM_CONCURRENT).fill(null).map(async (_, i) => {
      const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
      // Sign in as different test users
      await client.auth.signInWithPassword({
        email: `load-test-${i}@example.com`,
        password: 'test-password-123!'
      })
      return client
    })
  )

  // Fire concurrent bid requests
  console.log(`Firing ${NUM_CONCURRENT} concurrent bids...`)
  const results = await Promise.allSettled(
    clients.map((client, i) =>
      client.functions.invoke('place-bid', {
        body: {
          league_id: leagueId,
          tmdb_id: 12345,
          amount: 50 + i, // Different amounts
        }
      })
    )
  )

  // Analyze results
  const successes = results.filter(r => r.status === 'fulfilled')
  const failures = results.filter(r => r.status === 'rejected')

  console.log(`Successes: ${successes.length}`)
  console.log(`Failures: ${failures.length}`)

  // Only ONE should win (highest bid)
  // Others should get "outbid" errors
}
```

### What to Test for Race Conditions

1. **Same movie in multiple trades** - Should prevent accepting both
2. **Concurrent bid processing** - Only highest bid should win
3. **Fantasy budget exhaustion** - Can't spend more than available
4. **Trade execution conflicts** - Same movie can't be in two accepted trades

---

## Sources

- [Supabase Testing Docs](https://supabase.com/docs/guides/functions/unit-test)
- [Supabase Error Handling](https://supabase.com/docs/guides/functions/error-handling)
- [Deno Test Runner](https://docs.deno.com/runtime/manual/testing/)
- [Playwright Docs](https://playwright.dev/docs/intro)
