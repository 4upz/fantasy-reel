import FantasyReelCore
import SwiftUI

/// Remembers, on this device and for one account, which seasons' champions
/// have been revealed, so the reveal plays the first time a finished season is
/// opened and never again: not on refresh, on returning to the tab, on opening
/// or closing an iPhone Duo, or after relaunching (docs/IOS-DELIGHT-PLAN.md,
/// 5.3: "first view ever" is a stored flag, not `FRArrival`).
@MainActor
final class ChampionRevealMemory {
    private static var byUser: [String: ChampionRevealMemory] = [:]

    static func forUser(_ userID: String) -> ChampionRevealMemory {
        if let memory = byUser[userID] { return memory }
        let memory = ChampionRevealMemory(userID: userID)
        byUser[userID] = memory
        return memory
    }

    /// The newest seasons kept; one account sees a handful a year.
    private static let limit = 200

    private let key: String
    private var revealed: [String]

    private init(userID: String) {
        key = "fr.championsRevealed.\(userID)"
        revealed = UserDefaults.standard.stringArray(forKey: key) ?? []
    }

    func hasRevealed(_ seasonID: String) -> Bool {
        revealed.contains(seasonID)
    }

    /// Records the season as revealed. Returns `true` only the first time.
    func claim(_ seasonID: String) -> Bool {
        guard !hasRevealed(seasonID) else { return false }
        revealed = Array((revealed + [seasonID]).suffix(Self.limit))
        UserDefaults.standard.set(revealed, forKey: key)
        return true
    }
}

/// Which reveal a champion banner plays: the viewer and the season.
struct ChampionRevealKey: Equatable {
    let userID: String
    let seasonID: String
}

/// The I7 Marquee piece behind the champion: sunburst, winning card, stars.
///
/// Arriving, the sunburst is drawn small at its base, the card is smaller and grows up from the base, and
/// the stars are small; animating to settled opens the rays out, lifts the
/// card into place and pops the stars. With Reduce Motion on, the arriving
/// state only hides the layers, so the reveal is a cross-fade.
struct ChampionArt: View {
    var arriving = false
    var reduceMotion = false

    /// The sunburst's center on the 240 × 132 canvas (120, 127): the shared
    /// baseline in `generate.mjs`.
    private static let rayOrigin = UnitPoint(x: 0.5, y: 127.0 / 132.0)

    private var moves: Bool { arriving && !reduceMotion }

    var body: some View {
        let layers = MarqueeIllustration.champion.layers
        let width = MarqueeIllustration.champion.width
        ZStack {
            layer(layers[0])
                // Scale only: rotating about the base would swing rays below
                // it, over the label underneath.
                .scaleEffect(moves ? 0.3 : 1, anchor: Self.rayOrigin)
            layer(layers[1])
                .scaleEffect(moves ? 0.8 : 1, anchor: Self.rayOrigin)
            layer(layers[2])
                .scaleEffect(moves ? 0.4 : 1)
        }
        .frame(width: width, height: width / MarqueeIllustration.aspectRatio)
        .accessibilityHidden(true)
    }

    private func layer(_ name: String) -> some View {
        Image(name)
            .resizable()
            .scaledToFit()
            .opacity(arriving ? 0 : 1)
    }
}

/// "163 pts", counting up from 0 while a reveal runs (`startedAt` set), else
/// the total. Driven by the clock, not by animating the value, so it always
/// runs 0 → total once and never overshoots or merges with another
/// animation. The final figure's width is reserved, so the line doesn't shift
/// as digits are added.
struct CountingPoints: View {
    let total: Double
    /// Shows 0: the reveal is about to start.
    var arriving = false
    /// When the count began; `nil` once it is over.
    var startedAt: Date?

    var body: some View {
        ZStack(alignment: .leading) {
            Text(verbatim: Self.label(total)).hidden()
            if let startedAt {
                TimelineView(.animation) { context in
                    let progress = FRMotion.countUpProgress(elapsed: context.date.timeIntervalSince(startedAt))
                    Text(verbatim: Self.label(total * progress))
                }
            } else {
                Text(verbatim: Self.label(arriving ? 0 : total))
            }
        }
    }

    private static func label(_ points: Double) -> String {
        "\(SeasonText.total(points)) pts"
    }
}
