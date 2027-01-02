import ActivityKit
import FantasyReelAPI
import FantasyReelCore
import Foundation

/// Draft Live Activities (docs/IOS-LIVE-ACTIVITY-PLAN.md), the app's side.
///
/// The server decides when an activity starts (push-to-start at draft start
/// and on your turn), what it shows and when it ends, all behind the
/// `draft_live_activity` flag. So the app never starts one itself: it hands
/// the server this phone's push-to-start token and each running activity's
/// update token, tells it when the player swipes an activity away (so that
/// draft doesn't start another), and on sign-out ends them all and takes the
/// tokens back, so the next person on this phone never sees the last one's draft.
///
/// The push-to-start token is registered only while Live Activities are
/// allowed in iPhone Settings, with this phone's notification token: the
/// server lets a start's alert stand in for the "your turn" push on this
/// phone only, so turning Live Activities off must bring that push back.
@MainActor
final class LiveActivityCenter {
    private let repository: any LiveActivityRepository
    private let environment: PushEnvironment
    private let bundleID: String
    /// This phone's notification token (push_devices), once iOS has given one.
    private let deviceToken: @MainActor () -> String?
    private var userID: UserID?
    private var activitiesEnabled = ActivityAuthorizationInfo().areActivitiesEnabled
    /// The latest tokens iOS gave us, registered whenever someone is signed in.
    private var startToken: String?
    private var activityTokens: [String: LeagueID] = [:]
    private var registered: Set<String> = []
    /// The start token and notification token last registered together.
    private var registeredStart: (token: String, device: String?)?
    /// The start token taken back while Live Activities are off, once per launch.
    private var withdrawnStart: String?
    private var observers: [Task<Void, Never>] = []
    private var watched: Set<String> = []

    init(
        repository: any LiveActivityRepository,
        environment: PushEnvironment,
        bundleID: String,
        deviceToken: @escaping @MainActor () -> String?
    ) {
        self.repository = repository
        self.environment = environment
        self.bundleID = bundleID
        self.deviceToken = deviceToken
    }

    /// Called whenever the signed-in account changes (nil when signed out).
    func accountDidChange(_ userID: UserID?) async {
        let changed = userID != self.userID
        self.userID = userID
        if changed {
            registered.removeAll()
            registeredStart = nil
            withdrawnStart = nil
        }
        guard userID != nil else { return }
        startObserving()
        await registerPending()
    }

    /// Before signing out: ends every draft activity on this phone at once and
    /// forgets its tokens on the server. Bounded, so it never holds up sign-out.
    func prepareForSignOut() async {
        let tokens = Array(Set([startToken].compactMap(\.self) + activityTokens.keys))
        userID = nil
        registered.removeAll()
        registeredStart = nil
        withdrawnStart = nil
        activityTokens.removeAll()
        for activity in Activity<DraftActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        let repository = repository
        await withTaskGroup(of: Void.self) { group in
            group.addTask { try? await repository.unregister(tokens: tokens) }
            group.addTask { try? await Task.sleep(for: .seconds(3)) }
            await group.next()
            group.cancelAll()
        }
    }

    // MARK: Tokens

    private func startObserving() {
        guard observers.isEmpty else { return }
        observers.append(Task { [weak self] in
            for await data in Activity<DraftActivityAttributes>.pushToStartTokenUpdates {
                guard let self else { return }
                startToken = PushToken.hex(data)
                await registerPending()
            }
        })
        observers.append(Task { [weak self] in
            for await enabled in ActivityAuthorizationInfo().activityEnablementUpdates {
                await self?.activitiesEnablementDidChange(enabled)
            }
        })
        observers.append(Task { [weak self] in
            for await activity in Activity<DraftActivityAttributes>.activityUpdates {
                self?.watch(activity)
            }
        })
        for activity in Activity<DraftActivityAttributes>.activities { watch(activity) }
    }

    /// Follows one activity's update token; a push-to-start activity gets
    /// its token here too, a moment after it appears.
    private func watch(_ activity: Activity<DraftActivityAttributes>) {
        guard watched.insert(activity.id).inserted else { return }
        let leagueID = LeagueID(activity.attributes.leagueID)
        observers.append(Task { [weak self] in
            for await data in activity.pushTokenUpdates {
                guard let self else { return }
                activityTokens[PushToken.hex(data)] = leagueID
                await registerPending()
            }
        })
        observers.append(Task { [weak self] in
            // Straight from showing to dismissed is the player's swipe. An
            // activity that ended (the draft finished, iOS's 8 hours, or
            // sign-out) goes through .ended first and isn't reported.
            var previous = activity.activityState
            for await state in activity.activityStateUpdates {
                defer { previous = state }
                guard state == .dismissed, previous == .active || previous == .stale,
                      let token = activity.pushToken.map(PushToken.hex) else { continue }
                await self?.reportDismissal(leagueID: leagueID, token: token)
            }
        })
    }

    private func reportDismissal(leagueID: LeagueID, token: String) async {
        guard userID != nil else { return }
        activityTokens[token] = nil
        // If this fails, the server treats it as any ended activity: it may
        // start one again on the player's next turn.
        try? await repository.dismiss(leagueID: leagueID, token: token)
    }

    /// Live Activities turned off or back on in iPhone Settings. While off,
    /// the server must not think a start reaches this phone.
    private func activitiesEnablementDidChange(_ enabled: Bool) async {
        activitiesEnabled = enabled
        await registerPending()
    }

    /// PushCenter got this phone's notification token.
    func deviceTokenDidChange() async {
        await registerPending()
    }

    private func registerPending() async {
        guard userID != nil else { return }
        let repository = repository, environment = environment, bundleID = bundleID
        // Off, including turned off while the app wasn't running: the server
        // may still hold this phone's start token from an earlier launch.
        if !activitiesEnabled, let token = registeredStart?.token ?? startToken, withdrawnStart != token {
            withdrawnStart = token
            registeredStart = nil
            // If this fails, the "your turn" push is still skipped on this
            // phone until the next launch tries again.
            try? await repository.unregister(tokens: [token])
        }
        let device = deviceToken()
        if activitiesEnabled, let startToken,
           registeredStart?.token != startToken || registeredStart?.device != device {
            do {
                try await repository.registerStartToken(startToken, deviceToken: device, environment: environment, bundleID: bundleID)
                registeredStart = (startToken, device)
                withdrawnStart = nil
            } catch {
                // Tried again at the next launch or sign-in.
            }
        }
        for (token, leagueID) in activityTokens where !registered.contains(token) {
            do {
                try await repository.registerActivityToken(token, leagueID: leagueID, environment: environment, bundleID: bundleID)
                registered.insert(token)
            } catch {
                // A league this account isn't in (another account's activity
                // left on the phone) is refused; the server ends those anyway.
            }
        }
    }
}
