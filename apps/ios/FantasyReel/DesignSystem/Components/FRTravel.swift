import SwiftUI

/// The pieces of a "travel" moment: one view (a poster) leaving one place and
/// landing in another, drawn by a single overlay above both (the draft pick,
/// docs/IOS-DELIGHT-PLAN.md section 7).
///
/// - Mark each end with `.frTravelEnd(_:)` (`MovieRow(posterTravel:)` for a
///   row's poster; nil there means the list never takes part). Give an end
///   an `id` only while the overlay measures it, so a long list reports
///   nothing while it scrolls.
/// - Read the ends with `.overlayPreferenceValue(FRTravelAnchors.self)` on a
///   view that contains both, and draw the moving copy there (`.frLifted`)
///   with hit testing off and hidden from VoiceOver.
struct FRTravelAnchors: PreferenceKey {
    static let defaultValue: [String: Anchor<CGRect>] = [:]

    static func reduce(value: inout [String: Anchor<CGRect>], nextValue: () -> [String: Anchor<CGRect>]) {
        value.merge(nextValue()) { $1 }
    }
}

/// One end of a travel moment as it stands right now.
struct FRTravelEnd: Equatable {
    /// Reported to `FRTravelAnchors` under this id; nil reports nothing.
    var id: String?
    /// Picked up: slightly larger, with a shadow.
    var lifted = false
    /// Hidden while the moving copy stands in for it.
    var hidden = false
}

extension View {
    /// Applies a travel end's state. Apply it to every row of a list that
    /// takes part, idle ones too (`FRTravelEnd()`), so joining or leaving a
    /// moment never rebuilds the view (a poster would reload its image).
    func frTravelEnd(_ end: FRTravelEnd) -> some View {
        // Measured before the lift, so the moving copy starts at rest size.
        anchorPreference(key: FRTravelAnchors.self, value: .bounds) { anchor in
            end.id.map { [$0: anchor] } ?? [:]
        }
        .frLifted(end.lifted)
        .opacity(end.hidden ? 0 : 1)
    }

    /// The look of something picked up to travel.
    func frLifted(_ lifted: Bool) -> some View {
        scaleEffect(lifted ? 1.08 : 1)
            .shadow(color: .black.opacity(lifted ? 0.35 : 0), radius: lifted ? 8 : 0, y: lifted ? 4 : 0)
    }
}
