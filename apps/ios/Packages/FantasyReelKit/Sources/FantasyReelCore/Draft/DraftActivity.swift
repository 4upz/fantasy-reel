import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

// The draft Live Activity's data (docs/IOS-LIVE-ACTIVITY-PLAN.md). The server
// builds it (`draftActivityStates` in supabase/functions/_shared/
// draft-live-activity-state.ts) and iOS decodes its pushes with a plain
// `JSONDecoder`, so the property names are the JSON keys and dates are
// `Date`'s default encoding (seconds since 2001). Both sides are pinned to
// supabase/functions/_shared/fixtures/draft-live-activity.json.

/// Where the player stands in the draft.
public enum DraftActivityStatus: String, Codable, Sendable, Hashable, CaseIterable {
    case waiting, picking, upNext, onClock, autoPicking, done

    /// A status this build doesn't know shows as someone else picking, rather
    /// than failing the whole update.
    public init(from decoder: any Decoder) throws {
        self = DraftActivityStatus(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .picking
    }

    /// Your turn is here or next: the gold treatment.
    public var isYourMoment: Bool { self == .upNext || self == .onClock }
}

public enum DraftActivityPhase: String, Codable, Sendable, Hashable {
    case waiting, draft, counterpick, done

    public init(from decoder: any Decoder) throws {
        self = DraftActivityPhase(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .draft
    }
}

/// `DraftActivityAttributes.ContentState`: what changes while the draft runs.
public struct DraftActivityContent: Codable, Sendable, Hashable {
    public var status: DraftActivityStatus
    public var phase: DraftActivityPhase
    /// One-based pick in the current phase; 0 while waiting and when done.
    public var pickNumber: Int
    public var totalPicks: Int
    public var round: Int
    /// Picks before yours (0 on the clock). Nil when you have no turns left.
    public var picksUntilYou: Int?
    /// Who is picking now.
    public var currentName: String?
    public var lastPickName: String?
    public var lastPickTitle: String?
    /// When the current turn began; the timer counts up from it.
    public var turnStartedAt: Date
    /// The commissioner's planned start, while waiting.
    public var startsAt: Date?
    /// Movies you drafted, once done.
    public var draftedCount: Int?

    public init(
        status: DraftActivityStatus,
        phase: DraftActivityPhase,
        pickNumber: Int,
        totalPicks: Int,
        round: Int,
        picksUntilYou: Int? = nil,
        currentName: String? = nil,
        lastPickName: String? = nil,
        lastPickTitle: String? = nil,
        turnStartedAt: Date,
        startsAt: Date? = nil,
        draftedCount: Int? = nil
    ) {
        self.status = status
        self.phase = phase
        self.pickNumber = pickNumber
        self.totalPicks = totalPicks
        self.round = round
        self.picksUntilYou = picksUntilYou
        self.currentName = currentName
        self.lastPickName = lastPickName
        self.lastPickTitle = lastPickTitle
        self.turnStartedAt = turnStartedAt
        self.startsAt = startsAt
        self.draftedCount = draftedCount
    }
}

// MARK: Wording

extension DraftActivityContent {
    /// The big line.
    public var headline: String {
        switch status {
        case .waiting: "Draft starts soon"
        case .picking:
            if phase == .counterpick { "Counterpick round" } else if let currentName { "\(currentName) is picking" } else { "Draft in progress" }
        case .upNext: "You're up next"
        case .onClock: phase == .counterpick ? "Your counterpick" : "You're on the clock"
        case .autoPicking: "Auto-draft is picking"
        case .done: "The draft is done"
        }
    }

    /// The line under it.
    public var detail: String {
        switch status {
        case .waiting:
            guard let picksUntilYou else { return "The draft is about to start" }
            return "You pick \(Self.ordinal(picksUntilYou + 1)) · \(totalPicks) picks"
        case .picking:
            let who = phase == .counterpick ? currentName.map { "\($0) is choosing" } : nil
            let wait = picksUntilYou.map { $0 == 1 ? "you're up next" : "you're up in \($0) picks" } ?? "your picks are in"
            return [who, who == nil ? wait.capitalizedFirst : wait].compactMap(\.self).joined(separator: " · ")
        case .upNext:
            return [currentName.map { "\($0) is picking" }, "round \(round)"].compactMap(\.self).joined(separator: " · ").capitalizedFirst
        case .onClock:
            return lastPick.map { "Round \(round) · \($0)" } ?? "Round \(round)"
        case .autoPicking:
            return "For you, in a few seconds · round \(round)"
        case .done:
            guard let draftedCount else { return "Good luck this season" }
            return "You drafted \(draftedCount) \(draftedCount == 1 ? "movie" : "movies")"
        }
    }

    /// "Carol took Paper Moons".
    public var lastPick: String? {
        guard let lastPickTitle else { return nil }
        return "\(lastPickName ?? "Someone") took \(lastPickTitle)"
    }

    /// The short corner label: "Pick 14 of 48", "Counterpick 3 of 8", "Done".
    public var progressLabel: String {
        switch phase {
        case .waiting: "Not started"
        case .draft: "Pick \(pickNumber) of \(totalPicks)"
        case .counterpick: "Counterpick \(pickNumber) of \(totalPicks)"
        case .done: "Done"
        }
    }

    /// The compact Dynamic Island's trailing text when there is no timer to show.
    public var compactLabel: String {
        switch status {
        case .upNext: "Next"
        case .autoPicking: "Auto"
        case .done: "Done"
        default: picksUntilYou.map { "in \($0)" } ?? "Live"
        }
    }

    /// Bulbs before your ticket: one per pick until yours, at most `limit`.
    public func bulbs(limit: Int = 8) -> Int {
        min(max(picksUntilYou ?? 0, 0), limit)
    }

    static func ordinal(_ n: Int) -> String {
        let tens = n % 100
        let suffix = (11...13).contains(tens) ? "th" : [1: "st", 2: "nd", 3: "rd"][n % 10] ?? "th"
        return "\(n)\(suffix)"
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

#if canImport(ActivityKit) && os(iOS)
/// The draft Live Activity. Its name is the push's `attributes-type`; don't rename it.
public struct DraftActivityAttributes: ActivityAttributes {
    public typealias ContentState = DraftActivityContent

    public var leagueID: String
    public var leagueName: String
    public var teamName: String

    public init(leagueID: String, leagueName: String, teamName: String) {
        self.leagueID = leagueID
        self.leagueName = leagueName
        self.teamName = teamName
    }
}
#endif
