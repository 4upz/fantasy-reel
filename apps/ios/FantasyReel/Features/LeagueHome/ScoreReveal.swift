import SwiftUI

/// Remembers, on this device, which holdings were last shown as "Pending", so
/// the first time one is seen with a score it can roll in (M1) instead of
/// simply being there. Kept in the app's storage, keyed by holding id; an id
/// leaves once its score has been revealed.
@MainActor
final class PendingScoreMemory {
    static let shared = PendingScoreMemory()

    private static let key = "fr.pendingScoresSeen"
    private var ids: Set<String>

    init() {
        ids = Set(UserDefaults.standard.stringArray(forKey: Self.key) ?? [])
    }

    func notePending(_ id: String) {
        guard ids.insert(id).inserted else { return }
        save()
    }

    /// True once, the first time `id` is seen scored after being seen pending.
    func takeNewlyScored(_ id: String) -> Bool {
        guard ids.remove(id) != nil else { return false }
        save()
        return true
    }

    private func save() {
        UserDefaults.standard.set(Array(ids), forKey: Self.key)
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
        let memory = PendingScoreMemory.shared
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
