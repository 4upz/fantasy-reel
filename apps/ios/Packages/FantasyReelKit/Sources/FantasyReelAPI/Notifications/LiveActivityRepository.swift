import FantasyReelCore
import Foundation
import Supabase

/// Draft Live Activity tokens (docs/IOS-LIVE-ACTIVITY-PLAN.md). The server
/// starts and updates the activities; the app only tells it where to push.
public protocol LiveActivityRepository: Sendable {
    /// This phone's push-to-start token (`register_live_activity_start_token`).
    func registerStartToken(_ token: String, environment: PushEnvironment, bundleID: String) async throws(APIError)
    /// A running activity's update token, for one league's draft (`register_live_activity_token`),
    /// with this phone's notification token: an activity just started on your turn
    /// replaces that phone's "your turn" push.
    func registerActivityToken(_ token: String, leagueID: LeagueID, deviceToken: String?, environment: PushEnvironment, bundleID: String) async throws(APIError)
    /// Before signing out: forgets these tokens (`unregister_live_activity_tokens`).
    func unregister(tokens: [String]) async throws(APIError)
    /// The player swiped this league's activity away: no new one for this draft (`dismiss_live_activity`).
    /// `missing`: not seen, only found gone later; the server then ignores an activity iOS's 8 hours ended.
    func dismiss(leagueID: LeagueID, token: String, missing: Bool) async throws(APIError)
}

public struct SupabaseLiveActivityRepository: LiveActivityRepository {
    private let client: SupabaseClient

    public init(provider: SupabaseProvider) {
        self.client = provider.client
    }

    public func registerStartToken(_ token: String, environment: PushEnvironment, bundleID: String) async throws(APIError) {
        do {
            try await client.rpc("register_live_activity_start_token", params: [
                "p_token": token,
                "p_environment": environment.rawValue,
                "p_bundle_id": bundleID,
            ]).execute()
        } catch {
            throw APIError.wrap(error)
        }
    }

    public func registerActivityToken(_ token: String, leagueID: LeagueID, deviceToken: String?, environment: PushEnvironment, bundleID: String) async throws(APIError) {
        do {
            try await client.rpc("register_live_activity_token", params: [
                "p_league_id": leagueID.rawValue,
                "p_token": token,
                "p_device_token": deviceToken,
                "p_environment": environment.rawValue,
                "p_bundle_id": bundleID,
            ]).execute()
        } catch {
            throw APIError.wrap(error)
        }
    }

    public func unregister(tokens: [String]) async throws(APIError) {
        guard !tokens.isEmpty else { return }
        do {
            try await client.rpc("unregister_live_activity_tokens", params: ["p_tokens": tokens]).execute()
        } catch {
            throw APIError.wrap(error)
        }
    }

    public func dismiss(leagueID: LeagueID, token: String, missing: Bool) async throws(APIError) {
        struct Params: Encodable {
            let p_league_id: String
            let p_token: String
            let p_missing: Bool
        }
        do {
            try await client.rpc("dismiss_live_activity", params: Params(
                p_league_id: leagueID.rawValue, p_token: token, p_missing: missing
            )).execute()
        } catch {
            throw APIError.wrap(error)
        }
    }
}

/// Previews, screenshots and tests.
public actor InMemoryLiveActivityRepository: LiveActivityRepository {
    public private(set) var startTokens: [String] = []
    public private(set) var activityTokens: [String: LeagueID] = [:]
    public private(set) var dismissedLeagues: [LeagueID] = []

    public init() {}

    public func registerStartToken(_ token: String, environment: PushEnvironment, bundleID: String) async throws(APIError) {
        if !startTokens.contains(token) { startTokens.append(token) }
    }

    public func registerActivityToken(_ token: String, leagueID: LeagueID, deviceToken: String?, environment: PushEnvironment, bundleID: String) async throws(APIError) {
        activityTokens[token] = leagueID
    }

    public func unregister(tokens: [String]) async throws(APIError) {
        startTokens.removeAll { tokens.contains($0) }
        for token in tokens { activityTokens[token] = nil }
    }

    public func dismiss(leagueID: LeagueID, token: String, missing: Bool) async throws(APIError) {
        activityTokens[token] = nil
        if !dismissedLeagues.contains(leagueID) { dismissedLeagues.append(leagueID) }
    }
}
