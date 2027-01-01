#!/bin/bash
# SessionStart hook for Claude Code cloud sessions (see docs/CLOUD-SESSIONS.md).
# Brings up the local Supabase stack and writes the gitignored env files a local
# checkout has. Does nothing outside a cloud session.
#
#   cloud-session-start.sh notice   synchronous: tells Claude the stack is booting
#   cloud-session-start.sh          async: boots it, then reports the outcome.
#                                   Safe to rerun by hand if the stack is down

[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0

LOG=/tmp/cloud-session-start.log

if [ "$1" = "notice" ]; then
  echo "Cloud session: the local Supabase stack is starting in the background (log: $LOG)." \
    "A follow-up message reports when it is ready; don't run \`supabase start\` yourself meanwhile." \
    "Claude in Chrome and the browser pane aren't available here: verify UI with headless Playwright" \
    "(\`npm run test:e2e\`, or a script launching chromium from node_modules/@playwright/test with" \
    "executablePath set to E2E_CHROMIUM_PATH from apps/frontend/.env.local)."
  exit 0
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 0
# Async hooks deliver only the JSON on stdout; everything else goes to the log.
exec 3>&1 >"$LOG" 2>&1

report() {
  jq -n --arg ctx "$1" '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $ctx}}' >&3
  exit 0
}

fail() {
  report "Cloud session setup failed: $1. Details in $LOG."
}

# Background processes must not inherit fd 3: the hook only completes, and its
# report only reaches Claude, once every copy of its stdout is closed.
{ docker info >/dev/null 2>&1 || exec setsid nohup dockerd; } >/tmp/dockerd.log 2>&1 3>&- &

# npm writes node_modules/.package-lock.json on install, so this skips a VM
# restored after idle while still reinstalling when the lockfile changed.
if [ ! node_modules/.package-lock.json -nt package-lock.json ]; then
  npm ci --no-audit --no-fund || fail "npm ci failed"
fi

# Use the browser the cloud image ships; its revision rarely matches the
# lockfile's, so Playwright has to be told where it is. Otherwise install one.
chromium=${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}/chromium
if [ -x "$chromium" ]; then
  browser="Playwright uses the preinstalled Chromium"
else
  chromium=
  if (cd apps/frontend && npx playwright install chromium); then
    browser="Playwright Chromium is installed"
  else
    browser="Playwright's Chromium install failed, so E2E can't run until it's fixed"
  fi
fi

# Edge Functions run inside Docker and never see the session's environment, so
# provider keys set on the cloud environment are copied into their env file. It
# is written before `supabase start`, which is when the Edge Runtime reads it.
{
  echo "TMDB_API_KEY=${TMDB_API_KEY:-cloud-session-placeholder}"
  for key in MDBLIST_API_KEY OMDB_API_KEY; do
    [ -n "${!key}" ] && echo "$key=${!key}"
  done
} >supabase/functions/.env

tries=0
until docker info >/dev/null 2>&1; do
  ((++tries < 30)) || fail "the Docker daemon did not start (see /tmp/dockerd.log)"
  sleep 1
done

# The CLI CI pins, not the lockfile's: older ones load the Edge Runtime's entry
# point from deno.land, and their Realtime image needs IPv6, which the VM lacks.
version=$(sed -n '/supabase\/setup-cli/,/- name:/s/^ *version: *//p' .github/actions/start-test-stack/action.yml)
[ -n "$version" ] || fail "no Supabase CLI version found in start-test-stack/action.yml"
CLI=/opt/supabase-cli/$version
if [ ! -x "$CLI/supabase" ]; then
  mkdir -p "$CLI/bin"
  curl -fsSL --retry 3 "https://github.com/supabase/cli/releases/download/v$version/supabase_linux_amd64.tar.gz" |
    tar xz -C "$CLI" || fail "the Supabase CLI download failed"
fi

# The CLI asks for 65536 open files per container; the VM's hard limit is lower
# and can't be raised, so Docker would refuse to start the Edge Runtime.
cat >"$CLI/bin/docker" <<'EOF'
#!/bin/bash
exec /usr/bin/docker "${@/nofile=65536:65536/nofile=$(ulimit -Hn)}"
EOF
# `supabase` on PATH is this CLI with the settings it needs here. Docker Hub has
# the same images as public.ecr.aws, whose downloads redirect to a blocked host.
cat >/usr/local/bin/supabase <<EOF
#!/bin/bash
export SUPABASE_INTERNAL_IMAGE_REGISTRY=\${SUPABASE_INTERNAL_IMAGE_REGISTRY:-docker.io} DO_NOT_TRACK=1
export PATH="$CLI/bin:\$PATH"
exec "$CLI/supabase" "\$@"
EOF
chmod +x "$CLI/bin/docker" /usr/local/bin/supabase

# Edge Functions fetch esm.sh and TMDb from inside Docker, where the session's
# HTTPS proxy and its certificate don't exist. Relay the proxy to the bridge and
# add both to a local copy of the Edge Runtime image, under the name the CLI uses.
if [ -n "$HTTPS_PROXY" ]; then
  bridge=$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')
  # Restart the relay: the proxy's port can change between sessions.
  pkill -f cloud-docker-proxy.cjs && sleep 1
  setsid nohup node scripts/cloud-docker-proxy.cjs "$bridge" 3129 >/tmp/cloud-docker-proxy.log 2>&1 3>&- &

  runtime=supabase/edge-runtime:$(supabase services -o json 2>/dev/null |
    jq -r '.[] | select(.name == "supabase/edge-runtime").local')
  base=cloud-base/${runtime#supabase/}
  docker image inspect "$base" >/dev/null 2>&1 ||
    { docker pull -q "$runtime" && docker tag "$runtime" "$base"; } || fail "the Edge Runtime image download failed"
  context=$(mktemp -d)
  cp "${SSL_CERT_FILE:-/etc/ssl/certs/ca-certificates.crt}" "$context/ca.crt"
  cat >"$context/Dockerfile" <<EOF
FROM $base
COPY ca.crt /etc/ssl/certs/ca-certificates.crt
ENV DENO_CERT=/etc/ssl/certs/ca-certificates.crt SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENV HTTPS_PROXY=http://host.docker.internal:3129
EOF
  docker build -q -t "$runtime" "$context" || fail "the Edge Runtime image build failed"
  rm -rf "$context"
fi

# CI's readiness gate: auth, schema, an Edge Function over HTTP, and Realtime.
healthy() {
  STATUS=$(supabase status --output env 2>/dev/null) || return 1
  eval "$STATUS"
  NEXT_PUBLIC_SUPABASE_URL=$API_URL NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY \
    node scripts/check-draft-stack.cjs
}

# A resumed VM can come back with the containers stopped. `stop` keeps the data.
if ! healthy; then
  supabase stop
  # Without the dashboard and log pipeline, as in CI: nothing here uses them.
  supabase start --exclude studio,postgres-meta,logflare,vector || fail "supabase start failed"
  healthy || fail "the stack started but failed its health check"
fi

cat >apps/frontend/.env.local <<EOF
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
INBUCKET_URL=$INBUCKET_URL
${chromium:+E2E_CHROMIUM_PATH=$chromium}
EOF

# Like CI, and unlike .env.test.example: cron functions accept only this service key.
cat >supabase/functions/.env.test <<EOF
SUPABASE_URL=$API_URL
SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
EOF

if [ -n "$TMDB_API_KEY" ]; then
  tmdb="TMDb calls are live"
else
  tmdb="TMDb has a placeholder key, so only cached movies resolve"
fi
report "Cloud session: the local Supabase stack is ready (API $API_URL, DB $DB_URL), seeded from supabase/seed.sql. Run \`supabase\`, not \`npx supabase\`, for every CLI command. Wrote apps/frontend/.env.local, supabase/functions/.env and supabase/functions/.env.test. $tmdb. $browser."
