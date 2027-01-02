# Fantasy Reel iOS architecture

This is the contract every iOS feature thread builds on. The product requirements
live in `docs/IOS-REQUIREMENTS.md` (branch `codex/ios-parity-requirements`, PR #148);
the screen designs are the **v2** page of the "Native iOS mockups" design canvas.
Where this file and those disagree, raise it rather than silently picking one.

## Platform and toolchain

- **Xcode 27.1 (Swift 6.4), iOS 26.0 minimum, iPhone only.** Building with the
  iOS 27.1 SDK is what lets the app fill iPhone Duo's screens and get its
  side-mounted bars (`docs/IOS-DUO-PLAN.md`); APIs newer than iOS 26 go behind
  `if #available`. iOS 26 is what gives us
  Liquid Glass (`.glassEffect`, glass toolbars, the separated search tab) without
  hand-rolled blur. iPad is a later decision (O-03).
- Swift 6 language mode everywhere (strict concurrency). The app target sets
  `SWIFT_DEFAULT_ACTOR_ISOLATION = nonisolated` and
  `SWIFT_APPROACHABLE_CONCURRENCY = NO` on purpose, to match the package: nothing
  is main-actor by default, so mark every view model, store and UI helper
  `@MainActor` explicitly. Don't change these per feature.
- One third-party dependency: `supabase-swift` (2.x), pinned in
  `Packages/FantasyReelKit/Package.swift`. Add another only with a reason in the PR.

## Layout

```
apps/ios/
├── FantasyReel.xcodeproj         One app target. Its source folder is a *synchronized*
│                                 group: drop a .swift file into FantasyReel/ and it is
│                                 compiled. Feature work never needs to edit the project.
├── Config/                       xcconfigs (Supabase URL/key per build) and Info.plist.
│                                 FantasyReel.entitlements (Sign in with Apple, push,
│                                 Universal Links). Local overrides go in
│                                 Config/Local.xcconfig (gitignored).
├── FantasyReel/                  The app target: everything SwiftUI
│   ├── App/                      @main, AppEnvironment (dependency container), RootView
│   ├── Session/                  SessionStore (auth state + every auth action)
│   ├── Navigation/               Shell: league tabs, top bar, menu sheet, routing
│   ├── Infrastructure/           AsyncAction, announcements, foreground refresh
│   ├── DesignSystem/             Tokens (color, type, spacing) and shared components
│   ├── Features/<Area>/          One folder per feature area (see below)
│   └── Resources/                Asset catalog, fonts
└── Packages/FantasyReelKit/      Swift package, no SwiftUI
    ├── FantasyReelCore           Models, IDs, DateOnly, JSON coding, scoring, tab
    │                             rules, deep links, league grouping. Pure + tested.
    └── FantasyReelAPI            AppConfiguration, SupabaseProvider, EdgeFunctionClient,
                                  APIError, repositories, ChangeFeed (Realtime).
```

### Feature folders and owners

Each feature thread owns its folder under `FantasyReel/Features/` and, if it needs
pure logic or a repository, a matching file group in the package
(`FantasyReelCore/<Area>/`, `FantasyReelAPI/<Area>/`). Shared files (DesignSystem,
Navigation, Session, Core models listed below) change only with a note in the PR
saying why, so parallel threads don't collide.

| Folder | Screens (mockup v2) | Requirements |
| --- | --- | --- |
| `Auth` | Welcome, Log in, Sign up, Reset password | F-01, F-02, N-02, N-03, L-01 |
| `Leagues` | No leagues, Create league, Join league, invitations in the menu sheet | F-04, F-05 |
| `LeagueHome` | Home (overview) tab, edit team | F-10 |
| `Draft` | Draft setup, live draft, movie picker, counterpick round | F-08, F-09 |
| `Roster` | Roster tab, drops, team projection sheet | F-11, F-19 |
| `Bids` | Bids tab, place bid sheet, bid priorities | F-12 |
| `Trades` | Trades tab, trade composer | F-13 |
| `Standings` | Standings tab, team detail, projected standings | F-14, F-19 |
| `Movies` | Search tab, league movie detail | F-06, F-19 |
| `Wishlist` | Wishlist | F-07 |
| `Inbox` | Notifications | F-17 |
| `Account` | Account, display name, change password, delete account | F-02, F-03, L-01, L-02 |
| `Help` | How to Play (signed in and out), Discord bot guide | F-01, F-17 |
| `Admin` | Growth dashboard (`GrowthDashboardRow` goes on Account) | F-18 |
| `LeagueRules` | League rules (read-only) | V-01 |
| `LeagueSettings` | Owner settings, history, completed-season home (`CompletedSeasonHomeView`) | F-15, F-16 |

Today each folder holds a placeholder root view that the shell already routes to.
A feature thread replaces the placeholder's body; it keeps the type name and
initializer so the shell keeps compiling.

## Navigation (mockup v2)

- **Signed out:** `Auth` flow. **Signed in, no leagues:** `NoLeaguesView` with glass
  buttons at the top (avatar opens the menu sheet; search; notifications).
- **Signed in with a league:** `LeagueShellView` is a native `TabView`.
  - Before the season (setup, drafting, counterpicking): **Home, Draft, Roster**; opens on Draft.
  - Active: **Home, Roster, Bids, Trades, Standings**; opens on Home.
  - Completed: **Home, Standings, Roster, Draft** (mockup "Season complete").
  - A `Tab(role: .search)` gives the round search button beside the tab bar.
  - Rules live in `FantasyReelCore/Navigation/LeagueNavigation.swift` with tests.
- **Top bar:** a glass league pill (leading) opens the **menu sheet** (other leagues,
  invitations, create/join, Wishlist, Notifications, Account, How to Play, Support).
  Trailing: notifications bell with unread badge, and a league `⋯` menu with Rules,
  Draft results (active), History (2+ seasons), Settings (owner), and Share
  invite (owner, setup). `⋯` destinations push onto the current tab's stack.
- **One sheet per task, never a sheet on a sheet.** The menu sheet has its own
  `NavigationStack`; the bell opens that same sheet already showing Notifications.
  A flow that needs several steps (bid, trade, pick) is one sheet with pushes inside.
- **Every sheet goes through `ShellSheet`.** Never attach a local `.sheet` or
  `.fullScreenCover`. Add a case carrying the sheet's input (`case placeBid(MovieID)`)
  and map it in `ShellSheetView` (`SignedInRootView.swift`); present with
  `router.present(_:)`. While a sheet's form holds unsaved input, set
  `router.sheetHasUnsavedInput = true`; a link or the bell then asks before
  replacing it. Confirmation dialogs and alerts are fine locally.
- **Links only pre-fill.** Any app or website can open `fantasyreel://` links, so a
  sheet opened from a link (join code, invitation) fills in its form and waits for
  the user to tap the action. Nothing mutates on open.
- **Screen state is per season.** `LeagueShellView` is rebuilt when the league
  changes (`.id(season.id)`), so a tab root's `@State` model never outlives its
  season. Read the league from `\.leagueSelection`; don't cache the ID elsewhere.
- **A tab's main action sits at the bottom:** a tab root whose whole page exists
  for one or two actions ("Place Bid", "Propose Trade") pins them above the tab bar
  with `bottomActionBar` (`DesignSystem/Components/BottomActionBar.swift`), in thumb
  reach while the page scrolls. It is not repeated in the top bar or the page.
- **Notifications open from the top-bar bell only**; the menu sheet has no row for them.
- **Tab badges** (Bids: outbid count; Trades: offers waiting on you) are not wired
  yet. The Bids and Trades threads add `.badge(_:)` to their `Tab` in
  `LeagueShellView` from a small shell-level store; iOS draws both badges red.
- Routing: `ShellRouter` (`Navigation/ShellRouter.swift`) owns the selected tab, one
  `NavigationPath`-like array per tab, and the active sheet. Use
  `router.push(_:)`, `router.select(_:)`, `router.presentMenu(_:)`. Destinations are
  the `LeagueRoute` and `MenuRoute` enums; add a case for a new screen.
- Deep links (`DeepLink.parse`) arrive through `onOpenURL`, both `fantasyreel://`
  and Universal Links on the site (README, "Universal Links"); signed-out links are held
  by `SessionStore.pendingDeepLink` and replayed after sign-in.
- **Push (O-01):** `PushCenter` (`Infrastructure/PushCenter.swift`) owns permission,
  this phone's APNs token, the icon badge and taps. `AppDelegate` forwards the token
  and taps to it; `RootView` registers the token on every sign-in and turns a tap
  into a `DeepLink` (`PushPayload.destination`, the same place the inbox row opens).
  Sign-out removes the token first (`SessionStore.beforeSignOut`). Permission is only
  asked in context: `PushPromptCard` (League Home, draft room) and Push Notifications
  in Account. Which kinds are sent are server-side switches (`push_preferences`, one
  `PushCategory` per column); the server decides urgency (`interruptionLevel` in
  `supabase/functions/_shared/push-notifications.ts`).
- **Password recovery:** while `SessionStore.isRecoveringPassword` is true (a reset
  link signed the user in), `RootView` shows `ChooseNewPasswordView` in place of the
  app; saving a password or signing out ends it. `showsAppleRelayNotice` works the
  same way for a new Hide My Email account (L-01).
- **Auth wording and CAPTCHA:** `AuthService` returns the web's sentences
  (`AuthMessages`) with the Auth error code kept in `serverCode`. Any form that
  calls a CAPTCHA-protected endpoint (password sign-in, sign-up, reset, resend,
  reauthentication) owns a `SecurityCheck`, puts `.securityCheck(_:)` on its submit
  button, awaits `waitUntilReady` inside the submit's `AsyncAction` and sends
  `take()` as the token. The check runs out of sight and appears only when
  Cloudflare asks for interaction or the check fails.

## Layout rules from the design review

16pt page margin · 22pt card radius, no card inside a card · 64pt movie rows with
36×54 posters, one-line titles and a fixed 64pt trailing points column · one filled
primary action per card · a tab's main action in `bottomActionBar` above the tab
bar, never a floating button · whole-number points ("+28", "−4") · one sheet per multi-step task.
`DesignSystem/` implements these; prefer its components over new one-offs.

## Wide layouts (iPhone Duo)

The app is iPhone only, but iPhone Duo's inner display is tablet-sized (regular
width). Plan and measurements: `docs/IOS-DUO-PLAN.md`.

- **Build every scrolling screen on `FRPage`** (`DesignSystem/Components/FRPage.swift`).
  It owns the `ScrollView`, the side margin (`\.frPageMargin`, the
  margin iOS itself uses: 16pt on an iPhone, 20pt on both iPhone Duo screens;
  read once at the root by `frSystemPageMargin()`), section spacing, bottom
  padding and background, so screens don't. Put `.refreshable`, `.toolbar` and
  `.bottomActionBar` on the `FRPage`.
  - `FRPage { … }`: one column, centered and capped at
    `FRMetrics.readableWidth` (640pt) in every size class (no phone reaches
    it, so compact phones get today's layout). Use it for forms,
    settings, detail pages and anything read top to bottom.
  - `FRPage { leading } trailing: { trailing }`: two equal columns at regular
    width, for pages made of independent cards (League Home is the reference).
    Compact, or too narrow for two 320pt columns: `trailing` follows `leading`.
    Put the screen header in `leading`. If the compact order must differ from
    "all of leading, then all of trailing", read `\.frLayoutWidth` and move the
    section (League Home moves "Around the league").
- **When a screen can't be an `FRPage`**, use the helpers in
  `DesignSystem/Components/FRPageHelpers.swift`:
  - `frReadableListContent()` on a `List`, or `frReadableScrollContent()` on a
    sheet's own `ScrollView`, puts its rows in the same 640pt column. These set
    side margins on the scroll content instead of a frame, so the gutters still
    scroll. A List uses the larger of a content margin and the safe area, not
    their sum, which is why it has its own version. A plain `List`'s section
    headers ignore content margins, so they add `\.frScrollContentMargin` to
    their row insets.
  - `frReadableColumn()` is the frame-only cap, for content that doesn't scroll.
  - `frCarouselBleed()` on a horizontal carousel lets it run to the screen edges
    on a compact page and keeps it inside the column on a wide one.
- **Whether the columns are side by side right now** is `\.frColumnsSplit`
  (two-column pages only). It is false when a regular-width page is too narrow
  for two columns and stacks them (Split View, a sheet). Read it rather than
  repeating the 320pt rule.
- **Decide from `\.frLayoutWidth`** (`.compact` / `.regular`, set by `FRPage`
  from the horizontal size class), never from the device, screen size,
  orientation or `UIScreen`. Outside an `FRPage`, read `\.horizontalSizeClass`.
- The Duo's open screen is regular width both ways up (951 × 669 pt book
  pose, 669 × 951 pt upright). Upright is too narrow for two columns, so
  two-column pages stack (`\.frColumnsSplit` is false). While the device
  turns the size class briefly reads compact; don't start work on that change.
  `FRPage` caps its single column at `readableWidth` in every size class.
- No fixed widths tied to a screen. Caps (`readableWidth`, `actionBarWidth`)
  and the column minimum are the only width constants; add new ones to
  `FRMetrics` next to them.
- **Side by side (Duo plan P3).** A screen that puts two independent scrolling
  parts next to each other (the live draft room: board and movie picker) uses
  `ArrangementView { primary } secondary: { secondary }` with
  `.arrangementViewStyle(.split.axes(.horizontal))` behind
  `if #available(iOS 27.1, *)`, and a plain `HStack` of the two before that.
  Each part scrolls on its own; never put the `ArrangementView` inside a
  `ScrollView` or a `NavigationSplitView` inside it. Split only when the size
  class is regular **and** the width offered fits two
  `FRMetrics.minColumnWidth` columns (`FRMetrics.splitColumnWidth`), the same
  rule `FRPage` uses: the book pose splits, the upright open Duo and Split View
  stay single. The draft room is the reference (`DraftRoomLayout` in
  `Features/Draft/DraftView.swift`).
- **State that must survive opening or closing the Duo** lives above the
  layout switch. The draft picker's model belongs to the room
  (`DraftRoomModel.picker`), shared by the compact sheet and the wide pane, so
  the search, tab, filters and results stay put; a sheet whose content is now
  on screen beside it is dismissed when the layout becomes split.
- Keep the system bars standard (toolbar items, `TabView`, `safeAreaBar`). On the
  Duo they move into a vertical bar on the right edge on their own; a custom
  bar would not. The page's safe area already excludes that bar.
- Screenshots: `scripts/capture-screenshots.sh` (see the README) captures every
  scene on the Duo's outer display; check both displays before asking for review.

## Data and networking

- **Reads** use the Supabase client directly under RLS, as the web does:
  `env.supabase.client.from("leagues").select()...` inside a repository.
  Active rosters come only from the `team_holdings` view.
- **Mutations and anything complex** go through Edge Functions with
  `EdgeFunctionClient.invoke(_:body:timeout:)`. It attaches the session token, a
  per-request `x-request-id`, a deadline that covers token lookup + transport + decode,
  and turns failures into `APIError` (server message, status, code, raw body,
  `invalid_source_ids`, rate limit with retry time, timeout = *uncertain result*).
  Never auto-retry a mutation; reconcile instead (N-04).
- **League reads and lifecycle mutations** are shared contracts: `LeagueRepository`
  (seasons, `fetchMembers(of:)` for a season's active members with team and
  profile, `fetchSeriesSeasons(_:)` for history) and `LeagueLifecycleRepository`
  (`create-league`, `join-league`, every `update-league` action as a
  `LeagueUpdate` case, `start-next-season`). Draft order, removal and every
  other owner setting go through `update(_:_:)`; don't call `update-league`
  from a feature's own repository.
- Draft mutations carry a durable `request_id` UUID per logical attempt — distinct
  from the tracing header — and keep it across an uncertain retry (F-08).
- **Wire format:** snake_case keys with explicit `CodingKeys` in every model (no key
  strategy, it would mangle JSON dictionaries). `FRJSON.decoder` handles Postgres
  timestamps with or without fractional seconds. Date-only columns are `DateOnly`,
  never `Date`. Unknown enum values decode to `.unknown(String)` and enable nothing.
- IDs are typed (`LeagueID`, `TeamID`, `HoldingID`, …) so a TMDb ID can't be passed
  where a holding ID belongs.
- **Realtime** is an invalidation signal only (`ChangeFeed`); after a change,
  re-read a coherent state. Pair it with `.refreshOnForeground` (N-05).
- **Projected scores (Beta, F-19)** are gated by the server only:
  `get-movie-projections` answers `enabled: false` unless `projections_display`
  is on for the league's series. Each season's `LeagueSeasonStore.projections`
  (`ProjectionStore`, also `\.projectionStore` in the environment) batches the
  ids a render asks for into requests of up to 100 (the first one alone,
  as a probe), and an "off" answer or a
  failed first request turns it off for the season, so every screen renders
  as before. Show a chip only on an unscored movie; `ProjectionAccessory`
  builds the chip and its spoken label for a `ListRow`/`MovieRow` `accessory`.
  Projected standings (`ProjectedStandings` in Core, ported from the web's
  `projectedStandings.ts`) are nil until every held movie has an answer.
- Account switch / sign-out rebuilds the whole signed-in tree (`RootView` keys it by
  user ID), which drops every in-memory cache. Disk caches must be keyed by user ID.

## UI state conventions

- View models are `@Observable @MainActor final class`es owned by the screen
  (`@State var model = ...`). A view model takes the specific repositories it uses
  (`init(holdings: any HoldingsRepository, ...)`), never the whole `AppEnvironment`;
  the view reads `@Environment(AppEnvironment.self)` and passes them in.
  Because the repositories come from the environment, which `init` can't read,
  a screen creates its model once in `onAppear` into an optional `@State` and
  hands it to an inner view that takes `let model` (see `MovieSearchView`).
  `@State var model = Model(...)` in the initializer would build a new model,
  and start new reads, on every parent re-render.
- **Repositories are protocols** with a live `Supabase…Repository` and an in-memory
  fake (`FantasyReelAPI/Repositories/`). Add your feature's pair the same way, so
  previews (`AppEnvironment.preview(...)`) and tests never touch the network.
- Async loads expose `LoadState<Value>` and render with `LoadStateView`: loading,
  loaded, empty, failed(retry). Every screen has loading/empty/error states (N-07).
  Loading is a skeleton in the content's shape (`placeholder:`), never a spinner;
  see "Loading" in `FantasyReel/DesignSystem/README.md`.
- Buttons that call the server use `AsyncAction` (the `useAsyncAction` equivalent):
  a second tap while running is ignored, and the error stays visible inline.
- Errors are inline, never transient toasts. Announce status changes with
  `Announcer.announce(_:)`.
- Accessibility is part of done: Dynamic Type (all fonts scale), VoiceOver labels for
  scores ("plus 28 points", "pending"), 44pt targets, nothing by color alone.

## Configuration

`Config/Debug.xcconfig` points at local Supabase (`http://127.0.0.1:54321`); a
simulator reaches the Mac's localhost directly. Put a different URL/key (a phone
on your network, staging, production) in `Config/Local.xcconfig`, which is
gitignored and included last. Only the public anon key ever ships in the app.

## Testing

- Pure logic goes in `FantasyReelCore` with Swift Testing (`@Test`) — run with
  ⌘U on the `FantasyReelKit-Package` scheme in Xcode; CI runs it on every push.
- Port web fixtures where the web has them (scoring, rounding, bid-fit forecast).
- SwiftUI previews use the sample data in `DesignSystem/Previews/SampleData.swift`.
