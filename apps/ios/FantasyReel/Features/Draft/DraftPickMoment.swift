import FantasyReelCore
import Observation
import SwiftUI

/// Your own draft pick, from pressing Pick to the slot settling with a gold
/// ring (docs/IOS-DELIGHT-PLAN.md section 7, mockup `draft-pick.png`).
///
/// One per room, shared by the picker (sheet or pane), the board and the
/// room's travel overlay. Only `DraftMoviePickerView`'s Pick starts it, so a
/// refresh, a realtime update or someone else's pick never plays it. It never
/// blocks input: the overlay ignores touches and any tap ends it early.
@Observable
@MainActor
final class DraftPickMoment {
    struct Pick: Equatable {
        let token: Int
        let tmdbID: TMDbID
        /// The board slot it fills (`DraftSnapshot.pickMomentTarget`).
        let overallPick: Int
        let title: String
        let posterURL: String?
        let fromSheet: Bool
    }

    enum Phase: Equatable {
        case idle
        /// Sent; the slot shows "Saving your pick…" and the row's poster lifts.
        case saving(Pick)
        /// Saved; the overlay decides how it lands (`DraftPickLanding`).
        case landing(Pick)
        /// The poster is on its way from the row to the slot.
        case traveling(Pick)
        /// Landed: the gold ring, fading after about a second.
        case settled(Pick, DraftPickLanding)
    }

    nonisolated static let sourceID = "draft-pick-source"
    nonisolated static let destinationID = "draft-pick-destination"
    /// How long the ring shows before it fades (a screenshot scene holds it).
    var ringDuration: Duration = .seconds(1.1)

    private(set) var phase: Phase = .idle
    /// The view's Reduce Motion, from `begin`, for the moment's own animations.
    private var reduceMotion = false
    /// Bumped on each press of Pick: names that pick, and triggers its light tap.
    private(set) var token = 0

    var pick: Pick? {
        switch phase {
        case .idle: nil
        case .saving(let pick), .landing(let pick), .traveling(let pick), .settled(let pick, _): pick
        }
    }

    var isActive: Bool { phase != .idle }

    // MARK: Driving it

    /// Pick was confirmed: answer at once, before the server does.
    func begin(tmdbID: TMDbID, overallPick: Int, title: String, posterURL: String?, fromSheet: Bool, reduceMotion: Bool) {
        token += 1
        self.reduceMotion = reduceMotion
        let pick = Pick(
            token: token, tmdbID: tmdbID, overallPick: overallPick,
            title: title, posterURL: posterURL, fromSheet: fromSheet
        )
        frWithAnimation(.feedback, reduceMotion: reduceMotion) { phase = .saving(pick) }
    }

    /// The pick saved. Sheets and Reduce Motion land at once; side by side,
    /// the overlay measures both ends first (`resolve`).
    func saved() {
        guard case .saving(let pick) = phase else { return }
        if reduceMotion {
            land(pick, .crossFade)
        } else if pick.fromSheet {
            land(pick, .settle)
        } else {
            phase = .landing(pick)
        }
    }

    /// The overlay's answer once both ends are laid out.
    func resolve(_ landing: DraftPickLanding, token: Int) {
        guard case .landing(let pick) = phase, pick.token == token else { return }
        if landing == .travel {
            phase = .traveling(pick)
        } else {
            land(pick, landing)
        }
    }

    /// The traveling poster reached the slot.
    func arrived(token: Int) {
        guard case .traveling(let pick) = phase, pick.token == token else { return }
        land(pick, .travel)
    }

    /// The pick didn't save: the lifted poster drops back; the room's error
    /// banner says why.
    func failed() {
        guard case .saving = phase else { return }
        frWithAnimation(.change, reduceMotion: reduceMotion) { phase = .idle }
    }

    /// A tap during the moment ends it where it would have finished.
    func cutShort() {
        guard isActive, !phase.isSaving else { return }
        var instant = Transaction(animation: nil)
        instant.disablesAnimations = true
        withTransaction(instant) { phase = .idle }
    }

    private func land(_ pick: Pick, _ landing: DraftPickLanding) {
        // `.moment` is a cross-fade with Reduce Motion on.
        frWithAnimation(.moment, reduceMotion: reduceMotion) { phase = .settled(pick, landing) }
        let duration = ringDuration
        Task { [weak self] in
            try? await Task.sleep(for: duration)
            guard let self, case .settled(let current, _) = self.phase, current.token == pick.token else { return }
            withAnimation(FRMotion.fade) { self.phase = .idle }
        }
    }

    // MARK: Reading it

    /// The phase, for the picker row of `tmdbID` only (nil for other rows).
    func phase(forMovie tmdbID: TMDbID) -> Phase? {
        pick?.tmdbID == tmdbID ? phase : nil
    }

    /// The phase, for the board slot `overallPick` only (nil for other slots).
    func phase(atSlot overallPick: Int) -> Phase? {
        pick?.overallPick == overallPick ? phase : nil
    }
}

extension DraftPickMoment.Phase {
    /// The picker row's poster: lifted while saving, measured on landing,
    /// hidden while its copy travels.
    var pickerEnd: FRTravelEnd {
        switch self {
        case .saving: FRTravelEnd(lifted: true)
        case .landing: FRTravelEnd(id: DraftPickMoment.sourceID, lifted: true)
        case .traveling: FRTravelEnd(id: DraftPickMoment.sourceID, hidden: true)
        case .idle, .settled: FRTravelEnd()
        }
    }

    /// The slot's poster stays hidden until the moving copy lands on it.
    var slotEnd: FRTravelEnd {
        switch self {
        case .saving: FRTravelEnd(hidden: true)
        case .landing, .traveling: FRTravelEnd(id: DraftPickMoment.destinationID, hidden: true)
        case .idle, .settled: FRTravelEnd()
        }
    }

    /// The picked row fades while its poster is away.
    var fadesRow: Bool {
        switch self {
        case .traveling, .settled(_, .travel), .settled(_, .crossFade): true
        default: false
        }
    }

    var isSaving: Bool {
        if case .saving = self { true } else { false }
    }
}

/// Reads the moment for one row, so a phase change redraws that row and not
/// the whole list around it.
struct DraftPickMomentReader<Content: View>: View {
    let phase: () -> DraftPickMoment.Phase?
    @ViewBuilder let content: (DraftPickMoment.Phase?) -> Content

    var body: some View { content(phase()) }
}

extension DraftRoomModel {
    /// Drafts `movie` at your open turn with the pick moment: it answers at
    /// once, shows the slot saving, and lands the pick once it's saved and on
    /// the board. `onSaved` (closing the sheet) runs alongside the board's
    /// read, so the landing waits for whichever is slower, not both in turn.
    /// A refused pick drops back.
    func draftWithMoment(
        _ movie: MovieSearchResult,
        fromSheet: Bool,
        reduceMotion: Bool,
        onSaved: @MainActor () async -> Void = {}
    ) async {
        guard let target = snapshot?.pickMomentTarget(userID: userID) else { return }
        pickMoment.begin(
            tmdbID: movie.tmdbID, overallPick: target, title: movie.title,
            posterURL: movie.posterURL, fromSheet: fromSheet, reduceMotion: reduceMotion
        )
        guard await submit(.movie(movie.tmdbID), title: movie.title, whileRefreshing: onSaved) else {
            pickMoment.failed()
            return
        }
        pickMoment.saved()
    }
}

extension EnvironmentValues {
    /// The room's pick moment, for the board; nil outside the live room.
    @Entry var draftPickMoment: DraftPickMoment? = nil
}

/// Draws the poster's trip from the picker row to the board slot, above the
/// whole room. Measures both ends when a saved pick needs landing and tells
/// the moment how it lands.
struct DraftPickTravelOverlay: View {
    let moment: DraftPickMoment
    let anchors: [String: Anchor<CGRect>]

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        switch moment.phase {
        case .landing, .traveling: measured
        default: EmptyView()
        }
    }

    private var measured: some View {
        GeometryReader { proxy in
            let source = anchors[DraftPickMoment.sourceID].map { proxy[$0] }
            let destination = anchors[DraftPickMoment.destinationID].map { proxy[$0] }
            switch moment.phase {
            case .landing(let pick):
                Color.clear
                    .onAppear {
                        moment.resolve(DraftPickLanding.choose(
                            fromSheet: pick.fromSheet,
                            source: source,
                            destination: destination,
                            visible: CGRect(origin: .zero, size: proxy.size),
                            reduceMotion: reduceMotion
                        ), token: pick.token)
                    }
            case .traveling(let pick):
                if let source, let destination {
                    TravelingPoster(pick: pick, from: source, to: destination) {
                        moment.arrived(token: pick.token)
                    }
                    .id(pick.token)
                }
            default:
                EmptyView()
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct TravelingPoster: View {
    let pick: DraftPickMoment.Pick
    let from: CGRect
    let to: CGRect
    let onArrival: () -> Void

    @State private var arrived = false

    var body: some View {
        let frame = arrived ? to : from
        PosterImage(posterURL: pick.posterURL, title: pick.title, size: from.size)
            .frLifted(!arrived)
            .frame(width: frame.width, height: frame.height)
            .position(x: frame.midX, y: frame.midY)
            .onAppear {
                withAnimation(FRMotion.moment.animation) {
                    arrived = true
                } completion: {
                    onArrival()
                }
            }
    }
}
