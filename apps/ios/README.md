# Fantasy Reel for iOS

The native iPhone app. It talks to the same Supabase backend as the web app, so
the same accounts, leagues and seasons show up in both.

New to iOS? Read this page top to bottom once. [ARCHITECTURE.md](ARCHITECTURE.md)
is the reference for how the code is organized and the rules feature work follows.

## What you need

- A Mac with **Xcode 27.1** or newer (free from the Mac App Store). The app
  still runs on iOS 26, but it must be *built* with Xcode 27.1 to fill the
  iPhone Duo's screens and get its side-mounted bars
  ([../../docs/IOS-DUO-PLAN.md](../../docs/IOS-DUO-PLAN.md)).
- **Docker Desktop**, to run the local Supabase stack the Debug build talks to.
- Node, already needed for the web app (`npm install` at the repo root).

You do **not** need a paid Apple Developer account to run in the Simulator.

## First run

1. From the repo root, start the backend and seed test users:
   ```bash
   npx supabase start
   npx supabase db reset   # only the first time: wipes local data and seeds test users
   ```
2. Open `apps/ios/FantasyReel.xcodeproj` in Xcode.
3. Wait for "Resolving Package Graph" to finish (top of the window). Xcode
   downloads `supabase-swift` the first time.
4. Pick a simulator in the toolbar (for example **iPhone 17**, or **iPhone Duo**
   to check the folding phone) and press **⌘R**.
5. Tap **Log In** and use a seeded account, e.g. `alice@fantasyreel.test` /
   `testpass123!` (all four are listed in the repo's `CLAUDE.md`).

Run the unit tests by picking the **FantasyReelKit-Package** scheme in the
toolbar (next to the simulator menu) and pressing **⌘U**. They live in the
`FantasyReelKit` package. CI runs the same build and tests on every push that
touches `apps/ios/` (`.github/workflows/ios.yml`).

## Running on your own iPhone

1. Copy `Config/Local.example.xcconfig` to `Config/Local.xcconfig`.
2. Set `DEVELOPMENT_TEAM` to your team ID (Xcode → Settings → Accounts shows it;
   a free personal team works for your own device).
3. A phone can't reach your Mac's `127.0.0.1`. Set `SUPABASE_URL` in
   `Local.xcconfig` to your Mac's address on the same Wi-Fi, e.g.
   `http:/$()/192.168.1.20:54321` (the odd `$()` keeps xcconfig from reading
   `//` as a comment).

`Local.xcconfig` is gitignored, so these stay on your machine.

## How the pieces fit (short version)

| Folder | What lives there |
| --- | --- |
| `FantasyReel/App` | App entry point and the dependency container (`AppEnvironment`). |
| `FantasyReel/Session` | `SessionStore`: who is signed in, sign-in/out, auth links. |
| `FantasyReel/Navigation` | The shell: league tab bar, top bar, menu sheet, routing. |
| `FantasyReel/DesignSystem` | Colors, fonts and shared components from the v2 mockups. |
| `FantasyReel/Features/*` | One folder per feature. Most are placeholders today. |
| `Packages/FantasyReelKit` | Models, scoring, networking. No UI, fully unit-tested. |
| `Config` | Build settings: backend URL/key, bundle ID, URL scheme. |

The Xcode project uses a **synchronized folder**: any `.swift` file you add under
`FantasyReel/` is compiled automatically. You never need to edit the project file
to add a screen.

## Decisions made in this foundation

- **iOS 26 minimum, iPhone only.** The approved v2 designs are Liquid Glass,
  which is iOS 26. iPad can come later.
- **SwiftUI + Observation**, no third-party UI libraries. The only dependency is
  the official Supabase client.
- **Bundle ID `com.fantasyreel.ios`** (registered in team `TQC372U58U`) and
  URL scheme `fantasyreel`, both in `Config/Base.xcconfig`.
- **Production uses the custom domain** `https://api.fantasyreel.com`
  (Release.xcconfig), also when a Debug build points at production through
  Local.xcconfig. iOS shows the sign-in host in the Google/Discord prompt, so
  `<ref>.supabase.co` there reads like a third party.
- Sign-in links come back to `fantasyreel://auth/callback`, and password-reset
  links to `fantasyreel://auth/callback?flow=recovery`. Local Supabase allows both
  (`supabase/config.toml`); the production Supabase dashboard needs the same two
  URLs added under Authentication → URL Configuration before release.

## Sign-in setup

Email and password, Google and Discord work against local Supabase as they
are. Two pieces need settings from outside the repo:

- **Sign in with Apple** needs the Apple Developer account. Until then the
  Apple button shows "Sign in with Apple didn't finish" in the Simulator. Once
  the bundle ID is registered with the Sign in with Apple capability, turn on
  the Apple provider in Supabase (Authentication → Providers → Apple) and add
  the bundle ID to its Client IDs; the app's native flow needs no secret. To
  try it locally, set `enabled = true` and `client_id = "com.fantasyreel.ios"`
  under `[auth.external.apple]` in `supabase/config.toml`.
  A free personal team can't sign this capability for a phone. If Xcode
  reports a signing error about it, add `CODE_SIGN_ENTITLEMENTS =` to
  `Config/Local.xcconfig`; everything except the Apple button keeps working.
- **The security check (CAPTCHA)** only runs when `TURNSTILE_SITE_KEY` is
  set. Local Supabase has CAPTCHA off, so Debug leaves it empty. Production
  requires it (see the release checklist). It runs out of sight (Turnstile's
  `interaction-only` appearance on the Managed widget): the widget shows above
  the submit button only when Cloudflare wants the person to interact. To see
  that state, use Cloudflare's test site key `3x00000000000000000000FF`
  (always asks for interaction); `1x00000000000000000000BB` always passes
  without showing anything.

## Screenshots for pull requests

CI captures fixed screens (`FantasyReel/App/ScreenshotScenes.swift`) in light
and dark mode on every iOS run and uploads them as the `ios-screenshots`
artifact. To show them in a PR description, add the `ios-screenshots` label:
CI commits smaller copies to `apps/ios/docs/screenshots/` on the PR
branch, which the description can link. Remove the label once they're in, since
GitHub won't start CI on that bot commit by itself; your next push runs it. A
capture that comes out blank is retried, and if it stays blank nothing is
committed and the step fails, so check the run's warnings. To add a
screen, add a case to `ScreenshotScene`; signed-in scenes run the real shell
over in-memory repositories seeded in `ScreenshotData` (League of Culture,
the four seeded test accounts). Locally, set the `FR_SCREENSHOT`
environment variable to a case name in the scheme's Run options.

The label runs its own workflow, `ios-screenshots.yml` (tests stay in
`ios.yml`, so the label never adds a skipped or extra "Build and test" check).
It also captures every scene on **iPhone Duo**'s closed (outer) screen in dark
mode, as `duo-outer-*.png`, in a second job on its own Mac, which then makes the
commit, so a slow Duo capture can't time out the build. The commit only adds
or updates the PNGs it captured; anything else in `docs/screenshots/` (such as
hand-captured inner-screen sets) is kept, and a scene you remove needs its PNG
deleted by hand. Give hand captures names CI doesn't use (a folder of their own,
or a prefix like `duo-inner-`), or the next labelled run overwrites them. To refresh screenshots
later, remove the label and add it again. You can also run the workflow by hand
from the Actions tab (artifacts only, no commit). To capture them yourself,
boot an iPhone Duo simulator, build the app for it, and run from `apps/ios`:

```bash
scripts/capture-screenshots.sh <simulator-udid> path/to/FantasyReel.app build/duo --display outer --appearances dark
```

`--display inner` captures the open screen instead, once the simulator is
opened in its window (there is no command to open it). Launching with
`FR_LAYOUT_PROBE=1` prints the window's size, safe area and size classes to the
console whenever they change.

## Universal Links

Links to the website (`www.fantasyreel.com` or the bare domain) open the
matching screen in the app when it is installed: league pages, join links and
invitations, Movies, Wishlist, Settings and How to Play; `/dashboard` just opens
the app. Everything else (sign-in callbacks, `/unsubscribe`, the landing and
legal pages, and links the app can't parse, such as a truncated league id or a
join link with no code) stays in the browser.

- The app side is the `com.apple.developer.associated-domains` entitlement in
  `Config/FantasyReel.entitlements`; links arrive through `onOpenURL` and
  `DeepLink.parse`, like `fantasyreel://` links.
- The website serves `/.well-known/apple-app-site-association` from
  `apps/frontend/utils/app-links.ts`. Keep its patterns in step with
  `DeepLink.parse`: a path claimed there but not parsed here would open the app
  with nowhere to go. `scripts/tests/app-links.test.cjs` checks the list.
- Apple's CDN fetches the file and never follows redirects. The bare domain
  only gets the file once its redirect to www moves out of Vercel's domain
  settings into `next.config.ts` (already there, inert until then).
- iOS opens a universal link in the app only on a tap that leaves the site:
  from Messages, Mail, Notes, or another app. Typing the address in Safari, or
  following a link inside the site, stays in Safari. Long-press a link and
  choose "Open in Safari" to use the website instead; iOS remembers that choice
  for the domain until you pick "Open in Fantasy Reel" from the banner.
- Discord: a link opens the app only when Discord hands it to iOS. When Discord
  shows links in its own in-app browser, iOS never sees the tap and the page
  loads there. Switching that Discord setting off lets links open the app.
- Testing on a phone: install a build signed with the team (Xcode automatic
  signing adds Associated Domains to the App ID on the first device build),
  then tap a link in Notes. iOS caches Apple's copy of the file for a while;
  reinstalling the app refetches it.

## Not yet done (tracked for feature work)

- Every feature screen beyond sign-in and the shell (see the folder table in
  ARCHITECTURE.md for which thread owns which).
- TMDb attribution ("This product uses the TMDb API but is not endorsed or
  certified by TMDb.", with TMDb's logo) goes only on movie search: the
  Search tab, Place Bid's movie search and the draft's movie picker (Arik,
  2026-12-30). League, roster, bid, trade, standings, draft board, movie
  detail and wishlist screens show none.

## Release checklist (before the first TestFlight build)

Done (checked 2026-12-30):

- **Release configuration.** `Release.xcconfig` holds production's public
  values: the custom-domain URL, the anon key and the Turnstile site key (the
  same values the website ships). `Base.xcconfig` sets the signing team
  (`DEVELOPMENT_TEAM`) and the Discord bot's public application ID, which shows
  "Add to Discord" in the guide. `ITSAppUsesNonExemptEncryption` is `false` in
  `Info.plist`, so uploads skip the export-compliance question.
- **Privacy policy.** The approved iPhone storage, Apple sign-in (Hide My
  Email) and Cloudflare Turnstile wording is on `/privacy`.
- **Push notifications (O-01).** The App ID has Push and Time Sensitive, and
  production has the `APNS_KEY_P8`, `APNS_KEY_ID` and `APNS_TEAM_ID` secrets.
  Pushes have reached a real iPhone. Xcode signs TestFlight builds with the
  production `aps-environment` by itself.
- **Supabase redirect URLs.** `fantasyreel://auth/callback` and
  `fantasyreel://auth/callback?flow=recovery` are allowed in production, and
  the branded **Reset password** template passes `{{ .RedirectTo }}` on (see
  "Auth emails" in `docs/DEPLOYMENT.md`).
- **Sign in with Apple provider.** Enabled in production Supabase with
  `com.fantasyreel.ios` as its Client ID (2026-12-30). The app's native
  sign-in needs no Apple secret there.

Still to do:

- **Sign in with Apple.** Test it on a real iPhone, including Hide My Email (the app warns that a new account was
  made) and a first sign-in that shares the person's name. The custom Apple
  button draws the system `apple.logo` symbol; Apple's design rules ask custom
  buttons to use the logo-only artwork from Apple Design Resources, so swap
  that PDF into the asset catalog (vector data preserved) in
  `ProviderSignInButton.Provider.logo` before App Store review.
- **Apple token revocation on account deletion** (App Review 5.1.1(v)). Set
  the `delete-account` Edge Function secrets `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
  `APPLE_PRIVATE_KEY` (a Sign in with Apple key from the developer portal, the
  `.p8` contents) and `APPLE_CLIENT_ID` (the bundle ID). Without them deletion
  still works and logs a warning, but Apple keeps the app listed under the
  person's Apple ID.
- **App Store Connect app record.** Create the app (bundle ID
  `com.fantasyreel.ios`, name, primary language, SKU) so Xcode has somewhere
  to upload.
- **Upload.** In Xcode choose the "Any iOS Device" destination, Product →
  Archive, then Distribute App → TestFlight & App Store. Automatic signing
  creates the distribution certificate and profile. Raise
  `CURRENT_PROJECT_VERSION` for every upload after the first.
- **Testers.** Internal testers (people on the App Store Connect team) can
  install as soon as a build finishes processing. External testers need a
  Beta App Review first, which asks for a test account, contact details and a
  short "what to test" note.
- **Device checks.** On a TestFlight build: password reset from the app
  (the email link should open the app), a `www.fantasyreel.com` league link
  tapped in Notes (should open the app), and a push.
