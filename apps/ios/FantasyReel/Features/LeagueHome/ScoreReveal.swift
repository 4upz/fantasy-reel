import FantasyReelCore
import SwiftUI

/// Remembers, on this device and for one account, which holdings were last
/// shown as "Pending", so the first time one is seen with a score it can roll
/// in (M1) instead of simply being there. Kept in the app's storage, keyed by
/// holding id with when it was seen; an id leaves once its score has been
/// revealed, and entries older than a year are dropped on save.
@MainActor
final class PendingScoreMemory {
    private static var byUser: [String: PendingScoreMemory] = [:]

    static func forUser(_ userID: String) -> PendingScoreMemory {
        if let memory = byUser[userID] { return memory }
        let memory = PendingScoreMemory(userID: userID)
        byUser[userID] = memory
        return memory
    }

    private let key: String
    private var seenAt: [String: Date]

    private init(userID: String) {
        key = "fr.pendingScoresSeen.\(userID)"
        let stored = UserDefaults.standard.dictionary(forKey: key) as? [String: Double] ?? [:]
        seenAt = stored.mapValues { Date(timeIntervalSince1970: $0) }
    }

    func notePending(_ id: String) {
        guard seenAt[id] == nil else { return }
        seenAt[id] = .now
        save()
    }

    /// True once, the first time `id` is seen scored after being seen pending.
    func takeNewlyScored(_ id: String) -> Bool {
        guard seenAt.removeValue(forKey: id) != nil else { return false }
        save()
        return true
    }

    private func save() {
        let yearAgo = Date.now.addingTimeInterval(-365 * 86_400)
        seenAt = seenAt.filter { $0.value > yearAgo }
        UserDefaults.standard.set(seenAt.mapValues(\.timeIntervalSince1970), forKey: key)
    }
}

/// Draws `content` with a movie's points, rolling "Pending" into the score the
/// first time this device sees it scored (M1), whether that happens while the
/// screen is open or since it was last shown. With Reduce Motion on the score
/// just appears.
struct ScoreReveal<Content: View>: View {
    let id: String
    let points: Double?
    @ViewBuilder let content: (_ points: Double?) -> Content

    @Environment(LeagueSeasonStore.self) private var season
    @State private var holdsPending = false

    var body: some View {
        content(holdsPending ? nil : points)
            .frAnimation(.change, value: points)
            .onAppear { observe(points, onAppear: true) }
            // A score arriving while the row is on screen rolls in through
            // `.frAnimation`; nothing needs holding back.
            .onChange(of: points) { _, new in observe(new, onAppear: false) }
    }

    private func observe(_ points: Double?, onAppear: Bool) {
        let memory = PendingScoreMemory.forUser(season.userID.rawValue)
        guard points != nil else {
            memory.notePending(id)
            return
        }
        guard memory.takeNewlyScored(id), onAppear else { return }
        holdsPending = true
        Task { @MainActor in
            frWithAnimation(.change) { holdsPending = false }
        }
    }
}
