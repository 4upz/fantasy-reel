# Claude Code Cloud Sessions

How to give a Claude Code cloud session (claude.ai/code, the desktop app's cloud
option, `claude --cloud`) the same local test stack a laptop has. The model is
the E2E workflow (`.github/workflows/e2e-tests.yml` and its `start-test-stack`
action): it builds the whole stack on a clean Ubuntu runner with no secrets, and
a cloud session is the same kind of machine (Ubuntu 24.04, ~4 vCPU, 16 GB RAM, Docker available). The session also
uses the Supabase CLI version that action pins, not the lockfile's (see
[What the hook works around](#what-the-hook-works-around)).

Configuration lives in two places:

| Where | What | Runs |
|---|---|---|
| The cloud environment (claude.ai/code → environment selector → gear icon) | Network allowlist, setup script, optional provider keys | Setup script: once per environment, then cached as a filesystem snapshot (~7 days) |
| This repo: `.claude/settings.json` → [`scripts/cloud-session-start.sh`](../scripts/cloud-session-start.sh) | Starts Supabase, writes the gitignored env files, points Playwright at a Chromium | Every session start and resume; exits immediately outside the cloud |

## Cloud environment settings

These live in the environment dialog, not the repo. Changing the setup script or
the allowed domains rebuilds the cached snapshot.

**Network access:** Limited, with **Allow package managers** ticked. That already
covers npm, jsr.io, Docker Hub (Supabase's images), GitHub, Ubuntu apt and
nodejs.org. Add under **Allowed domains**:

```
esm.sh
dl.deno.land
api.themoviedb.org
image.tmdb.org
```

`esm.sh` is required: Edge Functions import from it, so they fail to boot
without it. Add `api.mdblist.com` / `www.omdbapi.com` only if you also add those
keys. Add `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` only
if the image stops shipping a Chromium.

`public.ecr.aws`, the CLI's default image registry, is allowed, but its downloads
redirect to a CloudFront host that isn't. The hook uses Docker Hub instead, so
that host doesn't need allowing. If Docker Hub ever rate-limits the downloads,
allow `d2glxqk2uabbnd.cloudfront.net` and set the environment variable
`SUPABASE_INTERNAL_IMAGE_REGISTRY=public.ecr.aws`.

**Setup script** (must finish in under ~5 minutes or nothing is cached; running
processes are never cached, only files):

```
#!/bin/bash
set -euo pipefail
# Deno, pinned to CI's version
curl -fsSL https://dl.deno.land/release/v2.6.4/deno-x86_64-unknown-linux-gnu.zip -o /tmp/deno.zip
python3 -m zipfile -e /tmp/deno.zip /usr/local/bin && chmod +x /usr/local/bin/deno
```

Bump the Deno version when CI's pin changes. Node is the image's default (CI pins
24.21.0). The image already has Docker, Chromium and Chromium's libraries.

**Environment variables:**

```
BASH_DEFAULT_TIMEOUT_MS=600000
```

`supabase start` and the test suites outlast the 2-minute default command
timeout.

## Provider keys

Testing needs none: CI runs with a placeholder `TMDB_API_KEY`, and the hook does
the same when no key is set. Anyone who uses the environment can read its
environment variables. Keys reach the Edge Functions through
`supabase/functions/.env`, which the hook writes.

| Key | How to provide it |
|---|---|
| `TMDB_API_KEY` (live search/browse) | Environment variable. Calls from inside the Edge Runtime go through the session's proxy. |
| `MDBLIST_API_KEY`, `OMDB_API_KEY` | Environment variable only. Both go in a query parameter, which an API credential can't attach. MDBList also has a small daily quota. |
| Resend, Discord, Sentry, Vercel, production Supabase | Leave out. Cloud sessions test against the local stack only. |

A key changed in the dialog reaches an existing session only after its VM
restarts; start a new session to pick it up immediately.

## How the hook runs

The hook runs twice per session start: a synchronous `notice` that tells Claude
the stack is booting (and that browser checks use headless Playwright), and an
async run that does the work without blocking the session. The async run logs
to `/tmp/cloud-session-start.log`, gates on `scripts/check-draft-stack.cjs` like
CI, and reports success or failure to Claude when it finishes. The seeded test
users and local URLs are listed in [supabase/README.md](../supabase/README.md).

Hooks load from the folder a session starts in. A session that starts above the
repo (a project thread, or one with several repositories) may not run this one;
run `scripts/cloud-session-start.sh` by hand there, or whenever the stack is down.
It takes about a minute and a half on a fresh VM.

Run `supabase` directly, not `npx supabase`: the hook installs a `supabase`
command with the settings below. The lockfile's CLI can't start the stack here,
and its `status` prints a service role key that cron functions reject.

## What the hook works around

A cloud VM differs from a laptop and from a GitHub runner in ways that each stop
the stack from starting:

| Limit | Symptom | What the hook does |
|---|---|---|
| `public.ecr.aws` downloads redirect to a blocked host | Image pulls fail with `Forbidden` | Pulls from Docker Hub |
| No IPv6 in the kernel | Older Realtime images exit with `eafnosupport` | Uses CI's CLI version, whose Realtime image falls back to IPv4 |
| `deno.land` is blocked | The lockfile CLI's Edge Runtime entry point can't load | Same: CI's CLI version doesn't import from it |
| Hard limit of 20,000 open files | The Edge Runtime container fails with `error setting rlimits` | Wraps `docker` to ask for the VM's limit instead of 65,536 |
| Containers can't reach the session's HTTPS proxy or verify its certificate | Edge Functions can't fetch `esm.sh` or TMDb | Relays the proxy to Docker's bridge ([`cloud-docker-proxy.cjs`](../scripts/cloud-docker-proxy.cjs)) and adds the certificate to a local copy of the Edge Runtime image. The network allowlist still applies |
| The image's Chromium isn't the lockfile's revision | Playwright can't find a browser | Sets `E2E_CHROMIUM_PATH`, which `playwright.config.ts` reads |

## What doesn't carry over

- **Plugins and user-scope MCP servers** (Supabase, Vercel) are enabled in user
  settings, which stay on your machine. Claude can query the local database with
  `psql` instead.
- **Claude in Chrome and the built-in browser pane** are local only.
