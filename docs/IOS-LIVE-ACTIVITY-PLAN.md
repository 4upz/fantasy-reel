# Draft Live Activity (iOS)

Status: design, waiting on Arik's pick of a direction (A or B). Mockups:
`docs/ios-live-activity/mockups/draft-live-activity.png` (`node render.js` in that
folder rebuilds it from the HTML).

## What it does

A Live Activity on the Lock Screen, in the Dynamic Island, and (iOS 27) on Apple
Watch, CarPlay and StandBy, that follows one league's draft: who is picking, the
last pick, how many picks until yours, and a timer. It turns gold when you are up
next and when you are on the clock, and ends with a summary of what you drafted.

States: draft waiting (only when `draft_start_date` is set), someone else
picking, you're up next, you're on the clock, auto-draft picking for you,
counterpick round, draft finished.

## Directions (Arik picks one)

- **A. Marquee ticket (recommended).** One headline, a row of bulbs counting the
  picks until your gold "YOU" ticket, the last pick on the bottom line, and a
  Marquee sunburst that brightens as your turn gets close. Reads at a glance and
  holds up in 8 to 12 team leagues.
- **B. Board strip.** The next five teams in snake order as monograms, the
  current team ringed in white and you in gold. Closer to the draft board, but
  names get cut off fast and it is busier on the Lock Screen and Watch.

## How it works

**No pick clock.** The app has no per-pick timer, so the timer counts *up* from
when the current turn began (`turnStartedAt` in the content state). SwiftUI's
`Text(timerInterval:countsDown: false)` ticks on the phone; no push per second.
The waiting state counts down to `draft_start_date`; the auto-draft state counts
down its 5-second pause.

**Starting.**
1. *Push-to-start at draft start.* The app registers its ActivityKit
   push-to-start token with the server (`pushToStartTokenUpdates`). When
   `start_draft` runs, each member with a token and the switch on gets a `start`
   push (with the required alert, "The draft has started"). iOS 26 is our
   minimum, so every device supports push-to-start (17.2+) and `input-push-token`
   (18+).
2. *Waiting state.* If the commissioner set a start time, a `start` push 30
   minutes before it (the every-minute cron checks).
3. *Your turn after 8 hours.* Apple ends an activity after 8 hours, so a slow
   draft gets a fresh `start` push when you're on the clock. Its alert replaces
   the usual "your turn" push, so the phone alerts once.

The app never starts an activity itself. The `draft_live_activity` flag and the
switch live on the server, and the app never reads flags, so a locally started
activity could appear while the flag is off. The app only registers tokens,
ends every activity at sign-out and takes its tokens back.

Every activity sends its own update token to the server (`pushTokenUpdates`),
keyed to device + league, replacing the old one.

**Updating.** State-based rather than a queue of events:
`syncDraftLiveActivities` (`supabase/functions/_shared/draft-live-activity.ts`)
reads the league's draft as it is, computes what each player's activity should
show, and pushes only what differs from the last push to that activity. Draft
mutations start a sync right after they commit (`EdgeRuntime.waitUntil`, like
`startAutoDraft`), and the every-minute `sync-draft-live-activities` cron syncs
every drafting league as the backstop, so a missed or repeated run costs
nothing.
- Ordinary picks go at `apns-priority: 5` (outside Apple's budget, no sound).
- "Up next" and "on the clock" go at priority 10, so they land at once. That is
  about two high-priority pushes per person per round, far under the budget; we
  don't need `NSSupportsLiveActivitiesFrequentUpdates`.
- The existing "your turn" notification stays as it is; the activity itself
  never alerts except on start.
- With several leagues drafting at once, `relevance-score` puts the one closest
  to your turn in the Dynamic Island.

**Slow drafts and Apple's 8-hour limit.** iOS ends a Live Activity after about 8
hours and keeps it on the Lock Screen for up to 4 more. The server records when
each activity started. For an activity older than 7.5 hours, it stops sending
updates and, the next time that person is on the clock, sends a fresh
push-to-start ("You're on the clock"). Once that activity has appeared and
registered its token, the "your turn" push still waiting for that phone is
skipped, so it usually alerts once; a phone that never shows the activity
(Live Activities off, an iPad) keeps its push, so the worst case is two alerts,
never none. So a draft that runs over days shows up
when it matters instead of sitting stale.

**Swiping it away.** If the player swipes a running activity off the Lock
Screen, the app tells the server (`dismiss_live_activity`), and that league's
draft starts no new one for them. iOS tells a running app about the swipe; if
the app wasn't running, it finds the activity gone the next time it opens or
returns to the foreground and reports it then (`p_missing`). The server counts
that as a swipe only if the activity was under 7.5 hours old, so one iOS ended
at 8 hours isn't mistaken for it. An activity the server ended itself doesn't
count, because its token is already gone. What can't be caught: a swipe with
the app closed, followed by the player's next turn before they open the app;
that turn restarts the activity once, and the next launch reports the swipe.

**Ending.** On activation (the draft is done) an `end` push with the final state
and `dismissal-date` one hour later. Leaving or being removed from the league,
or the switch going off, ends it at once (`dismissal-date` in the past).

**Switches.** A new `draft_live_activity` feature flag (off by default, gated in
the Edge Functions, like `auto_draft`) for rollout, and a per-person switch,
"Draft Live Activities", under Account → Push Notifications (a new
`push_preferences` column). iOS's own per-app Live Activities switch also
applies; the app reports `areActivitiesEnabled` with its token.

## Building it

- **Widget extension** `FantasyReelWidgets` (bundle id
  `com.fantasyreel.ios.widgets`), the first non-app target, so this PR edits
  `project.pbxproj` with a note. App Info.plist gets `NSSupportsLiveActivities`.
  Automatic signing with `-allowProvisioningUpdates` registers the new App ID;
  nothing to do by hand in the developer portal.
- **Shared type.** `DraftActivityAttributes` (the push's `attributes-type` must
  match this name) and its `ContentState` live in one file compiled into both
  targets. The state is built by a pure function in FantasyReelCore from a
  `DraftSnapshot`, and the server builds the same JSON in
  `_shared/live-activity.ts`; a test pins both to the same fixture so they can't
  drift. Plain `Codable`, no custom date strategy (APNs decodes with defaults, so
  dates are seconds since 2001 as Double; we encode them that way on the server).
- **Images.** The widget can't download. The finished-draft poster chips come
  from an App Group cache the app fills (`group.com.fantasyreel.ios`); pushed
  while the app is closed, the card shows the count without posters. Team marks
  are monograms, not avatars.
- **Server.** Migration: `live_activity_start_tokens` (push-to-start per
  phone), `live_activity_tokens` (update token per phone and league, with
  `started_at` and the last state pushed), `live_activity_starts` (one start per
  player and moment), the `push_preferences` column, the flag row, and
  retention in `purge_expired_data()`. Registration RPCs
  `register_live_activity_start_token` / `register_live_activity_token` /
  `unregister_live_activity_tokens`. APNs sending shares `postToApns` with the
  alert pushes (`_shared/push-notifications.ts`), with
  `apns-push-type: liveactivity` and topic
  `com.fantasyreel.ios.push-type.liveactivity`. A dead token is deleted. The
  first turn's timer starts at the league row's last change, as auto-draft's
  5-second pause does.
- **Privacy policy.** The "iPhone notifications" paragraph gets a sentence that
  Live Activity tokens are stored and used the same way (wording in the PR for
  Arik to approve). Live Activities show league, team and movie names on the Lock
  Screen, which the existing sentence about notification content covers.
- **Duo and ordinary iPhones.** Checked in the simulator on both, closed and
  open, plus landscape. Apple says the Dynamic Island is limited in width on
  iPhone Duo and in landscape, so the compact trailing view drops to "in 4" / the gold mark when
  `isDynamicIslandLimitedInWidth`).

## Pull requests (one stack)

1. This plan and mockups (docs only).
2. Backend: migration, RPCs, sync, sending, flag, backstop cron. Nothing visible while the
   flag is off.
3. iOS: widget extension, app-side start and token registration, Account switch,
   screenshots.

Production steps (migration push, function deploys, turning the flag on) wait for
Arik's yes.

## Sources

- Apple, [Starting and updating Live Activities with ActivityKit push notifications](https://developer.apple.com/documentation/activitykit/starting-and-updating-live-activities-with-activitykit-push-notifications)
- Apple, [Displaying live data with Live Activities](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)
- WWDC26, [Live Activities essentials](https://developer.apple.com/videos/play/wwdc2026/223/) (landscape Dynamic Island, StandBy, `.small` family)
